"""Offline tests for the GitLab release publishing path.

Covers the failure modes seen in production:
- a publish must never delete/recreate the 'latest' tag (that wipes the release
  and every asset link);
- publishing one app must not remove other apps' assets;
- only superseded versions of the same app/arch/patch identity are pruned;
- repeated uploads must collapse to one package entry per filename;
- dead manifest references are cleared.

Run with: python tests/test_gitlab_release.py
"""

import importlib.util
import json
import os
import shutil
import sys
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]


class FakeResponse:
    def __init__(self, status_code=200, body=None):
        self.status_code = status_code
        self._body = body or {}
        self.text = ""

    def json(self):
        return self._body

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


def _load(path: Path, name: str):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


gitlab_api = _load(ROOT / "src" / "gitlab_api.py", "gitlab_api_for_tests")
publish = _load(ROOT / "scripts" / "gitlab_publish_release.py", "gitlab_publish_for_tests")


def test_existing_tag_and_release_are_not_deleted():
    calls = []

    def fake_api(method, path, **kwargs):
        calls.append((method, path))
        if method == "GET" and path.startswith("/repository/tags/"):
            return FakeResponse(200, {})
        if method == "GET" and path.startswith("/releases/"):
            return FakeResponse(200, {"name": "n", "description": "d"})
        if method == "PUT" and path.startswith("/releases/"):
            return FakeResponse(200, {})
        raise AssertionError(f"unexpected call {method} {path}")

    with mock.patch.object(gitlab_api, "api", fake_api):
        gitlab_api.ensure_release("latest", "name", "desc", "main")

    assert not any(
        method == "DELETE" or path == "/repository/tags" for method, path in calls
    ), f"publishing must not move/delete the tag, calls: {calls}"
    assert ("PUT", "/releases/latest") in calls


def test_missing_tag_and_release_are_created():
    calls = []

    def fake_api(method, path, **kwargs):
        calls.append((method, path))
        if method == "GET" and path.startswith("/repository/tags/"):
            return FakeResponse(404)
        if method == "POST" and path == "/repository/tags":
            return FakeResponse(201, {})
        if method == "GET" and path.startswith("/releases/"):
            return FakeResponse(404)
        if method == "POST" and path == "/releases":
            return FakeResponse(201, {})
        raise AssertionError(f"unexpected call {method} {path}")

    with mock.patch.object(gitlab_api, "api", fake_api):
        gitlab_api.ensure_release("latest", "name", "desc", "abc123")

    assert ("POST", "/repository/tags") in calls
    assert ("POST", "/releases") in calls


def test_duplicate_package_entries_collapse_to_newest():
    files = [
        {"id": 1, "file_name": "app-v1.apk"},
        {"id": 4, "file_name": "app-v1.apk"},
        {"id": 2, "file_name": "other-v1.apk"},
    ]
    deleted = []

    def fake_api(method, path, **kwargs):
        deleted.append(path)
        return FakeResponse(204)

    with mock.patch.object(gitlab_api, "list_package_files", lambda: files), \
         mock.patch.object(gitlab_api, "_package_id", lambda: 9), \
         mock.patch.object(gitlab_api, "api", fake_api):
        removed = gitlab_api.dedupe_package_files()

    assert removed == 1
    assert deleted == ["/packages/9/package_files/1"], "keep the newest copy, drop old ones"


def test_superseded_only_matches_same_app_arch_and_patch():
    keep = {"google-news-universal-src-v2.apk", "discord-arm64-v8a-src-v9.apk"}
    candidates = {
        "google-news-universal-src-v1.apk",      # superseded
        "google-news-arm64-v8a-src-v1.apk",      # different arch -> keep
        "other-app-universal-src-v1.apk",        # different app -> keep
        "discord-arm64-v8a-src-v8.apk",          # superseded
    }
    assert publish.superseded_apks(keep, candidates) == [
        "discord-arm64-v8a-src-v8.apk",
        "google-news-universal-src-v1.apk",
    ]


def test_dead_manifest_references_are_cleared():
    path = ROOT / ".manifest-clear-test.json"
    path.write_text(json.dumps({
        "entries": {
            "a|src|universal": {"apk": "ok-app-universal-src-v1.apk", "built_version": "1"},
            "b|src|universal": {"apk": "hush-unpacker-0.25.0.apk", "built_version": ""},
        }
    }), encoding="utf-8")
    try:
        assert publish.manifest_apk_names(path) == {
            "ok-app-universal-src-v1.apk", "hush-unpacker-0.25.0.apk"
        }
        cleared = publish.prune_manifest_entries(path, {"ok-app-universal-src-v1.apk"})
        data = json.loads(path.read_text(encoding="utf-8"))
        assert cleared == 1
        assert data["entries"]["b|src|universal"]["apk"] == ""
        assert publish.manifest_apk_names(path) == {"ok-app-universal-src-v1.apk"}
    finally:
        path.unlink(missing_ok=True)


def test_publish_is_incremental_and_prunes_only_superseded():
    api = publish.gitlab_api
    work = ROOT / ".publish-test"
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir()
    try:
        (work / "keep-app-universal-src-v2.apk").write_bytes(b"new apk")
        (work / "manifest.json").write_text(json.dumps({
            "entries": {
                "keep-app|src|universal": {"apk": "keep-app-universal-src-v2.apk"},
                "other-app|src|universal": {"apk": "other-app-universal-src-v9.apk"},
                "tool|src|universal": {"apk": "hush-unpacker-0.25.0.apk"},
            }
        }), encoding="utf-8")

        links = [
            {"id": 11, "name": "keep-app-universal-src-v1.apk", "url": "url/v1"},
            {"id": 12, "name": "other-app-universal-src-v9.apk", "url": "url/v9"},
        ]
        package = [
            {"id": 1, "file_name": "keep-app-universal-src-v1.apk"},
            {"id": 2, "file_name": "other-app-universal-src-v9.apk"},
        ]
        created, deleted_links, deleted_files = [], [], []

        def fake_upload(path):
            name = Path(path).name
            package.append({"id": 90 + len(package), "file_name": name})
            return f"url/{name}"

        def fake_api(method, path, **kwargs):
            if method in ("POST", "PUT") and path.endswith("/assets/links"):
                created.append(kwargs["json"]["name"])
                return FakeResponse(201, {"id": 100 + len(created)})
            if method == "GET" and path.startswith("/releases/"):
                return FakeResponse(200, {"name": "n", "description": "d"})
            if method == "PUT" and path.startswith("/releases/"):
                return FakeResponse(200, {})
            raise AssertionError(f"unexpected call {method} {path}")

        with mock.patch.object(api, "list_package_files", lambda: [dict(f) for f in package]), \
             mock.patch.object(api, "list_asset_links", lambda tag: [dict(l) for l in links]), \
             mock.patch.object(api, "upload_package_file", fake_upload), \
             mock.patch.object(api, "delete_package_file", lambda n: deleted_files.append(n) or True), \
             mock.patch.object(api, "delete_asset_link", lambda tag, i: deleted_links.append(i) or True), \
             mock.patch.object(api, "dedupe_package_files", lambda: 0), \
             mock.patch.object(api, "ensure_release", lambda *a, **k: {}), \
             mock.patch.object(api, "package_file_url", lambda n: f"url/{n}"), \
             mock.patch.object(api, "api", fake_api), \
             mock.patch.object(sys, "argv", ["publish", "--apks-dir", str(work), "--merge"]):
            rc = publish.main()

        assert rc == 0
        assert "keep-app-universal-src-v2.apk" in created
        assert 11 in deleted_links, "the previous version's link must be replaced"
        assert "keep-app-universal-src-v1.apk" in deleted_files
        assert 12 not in deleted_links, "other apps must never lose their link"
        assert "other-app-universal-src-v9.apk" not in deleted_files
        assert "hush-unpacker-0.25.0.apk" not in created
    finally:
        shutil.rmtree(work, ignore_errors=True)


_PROJECT = {
    "path_with_namespace": "Grininja/community-builds",
    "permissions": {
        "project_access": {"access_level": 30},
        "group_access": None,
    },
}


def test_publish_access_problem_names_reporter_and_read_scope():
    problem = gitlab_api.publish_access_problem(
        {"username": "reader"},
        {"scopes": ["read_api"]},
        {
            "path_with_namespace": "Grininja/community-builds",
            "permissions": {
                "project_access": {"access_level": 20},
                "group_access": None,
            },
        },
        "88812153",
    )
    assert problem is not None
    assert "Reporter" in problem
    assert "read_api" in problem
    assert "Grininja/community-builds" in problem
    assert "Developer" in problem


def test_publish_access_problem_names_wrong_project_token():
    problem = gitlab_api.publish_access_problem(
        {"username": "project_87288318_bot_abc"},
        {"scopes": ["api"]},
        {
            "path_with_namespace": "Grininja/community-builds",
            "permissions": {"project_access": None, "group_access": None},
        },
        "88812153",
    )
    assert problem is not None
    assert "87288318" in problem
    assert "not a member" in problem


def test_publish_access_problem_allows_developer_with_api_scope():
    assert gitlab_api.publish_access_problem(
        {"username": "project_88812153_bot_abc"},
        {"scopes": ["api"]},
        _PROJECT,
        "88812153",
    ) is None


def test_publish_access_problem_allows_group_maintainer():
    project = {
        "path_with_namespace": "Grininja/community-builds",
        "permissions": {
            "project_access": None,
            "group_access": {"access_level": 40},
        },
    }
    assert gitlab_api.publish_access_problem(
        {"username": "builder"},
        {"scopes": ["api", "read_api"]},
        project,
        "88812153",
    ) is None


def test_publish_access_problem_ignores_empty_scope_list():
    # Fine-grained tokens can return an empty classic scope list. Don't treat
    # that as proof the token cannot write.
    assert gitlab_api.publish_access_problem(
        {"username": "builder"},
        {"scopes": []},
        _PROJECT,
        "88812153",
    ) is None


def test_publish_access_problem_missing_permissions_is_inconclusive():
    assert gitlab_api.publish_access_problem(
        {"username": "builder"},
        None,
        {"path_with_namespace": "Grininja/community-builds"},
        "88812153",
    ) is None


def _capable_responses(calls, put_status=201, put_text=""):
    def instance(method, path, **kwargs):
        calls.append(("instance", method, path))
        if path == "/user":
            return FakeResponse(200, {"username": "project_88812153_bot_abc"})
        if path == "/personal_access_tokens/self":
            return FakeResponse(200, {"scopes": ["api"]})
        raise AssertionError(path)

    def project_api(method, path, **kwargs):
        calls.append(("project", method, path))
        if method == "GET" and path == "":
            return FakeResponse(200, _PROJECT)
        if method == "PUT":
            response = FakeResponse(put_status, {})
            response.text = put_text
            return response
        raise AssertionError((method, path))

    return instance, project_api


def test_upload_stops_before_put_when_token_cannot_publish():
    gitlab_api._reset_publish_access_cache()
    calls = []

    def instance(method, path, **kwargs):
        calls.append(("instance", method, path))
        if path == "/user":
            return FakeResponse(200, {"username": "reader"})
        if path == "/personal_access_tokens/self":
            return FakeResponse(200, {"scopes": ["read_api"]})
        raise AssertionError(path)

    def project_api(method, path, **kwargs):
        calls.append(("project", method, path))
        assert method == "GET" and path == ""
        return FakeResponse(200, {
            "path_with_namespace": "Grininja/community-builds",
            "permissions": {
                "project_access": {"access_level": 20},
                "group_access": None,
            },
        })

    apk = Path("/tmp/gl-upload-denied.apk")
    apk.write_bytes(b"apk")
    try:
        with mock.patch.dict(os.environ, {"GITLAB_TOKEN": "t", "GITLAB_PROJECT_ID": "88812153"}), \
             mock.patch.object(gitlab_api, "instance_api", instance), \
             mock.patch.object(gitlab_api, "api", project_api):
            try:
                gitlab_api.upload_package_file(apk)
            except RuntimeError as exc:
                text = str(exc)
            else:
                raise AssertionError("upload should have failed before PUT")
        assert "Reporter" in text
        assert "read_api" in text
        assert not any(method == "PUT" for _, method, _ in calls)
    finally:
        apk.unlink(missing_ok=True)
        gitlab_api._reset_publish_access_cache()


def test_upload_puts_when_token_can_publish():
    gitlab_api._reset_publish_access_cache()
    calls = []
    instance, project_api = _capable_responses(calls)
    apk = Path("/tmp/gl-upload-ok.apk")
    apk.write_bytes(b"apk")
    try:
        with mock.patch.dict(os.environ, {"GITLAB_TOKEN": "t", "GITLAB_PROJECT_ID": "88812153"}), \
             mock.patch.object(gitlab_api, "instance_api", instance), \
             mock.patch.object(gitlab_api, "api", project_api):
            url = gitlab_api.upload_package_file(apk)
        assert url.endswith("/packages/generic/morphe-apks/latest/gl-upload-ok.apk")
        assert ("project", "PUT", "/packages/generic/morphe-apks/latest/gl-upload-ok.apk") in calls
    finally:
        apk.unlink(missing_ok=True)
        gitlab_api._reset_publish_access_cache()


def test_upload_403_explains_protection_when_token_looks_allowed():
    gitlab_api._reset_publish_access_cache()
    calls = []
    instance, project_api = _capable_responses(
        calls, put_status=403, put_text='{"message":"403 Forbidden"}')
    apk = Path("/tmp/gl-upload-403.apk")
    apk.write_bytes(b"apk")
    try:
        with mock.patch.dict(os.environ, {"GITLAB_TOKEN": "t", "GITLAB_PROJECT_ID": "88812153"}), \
             mock.patch.object(gitlab_api, "instance_api", instance), \
             mock.patch.object(gitlab_api, "api", project_api):
            try:
                gitlab_api.upload_package_file(apk)
            except RuntimeError as exc:
                text = str(exc)
            else:
                raise AssertionError("403 should fail the upload")
        assert "403 Forbidden" in text
        assert "Protected packages" in text
        assert "Developer" in text
    finally:
        apk.unlink(missing_ok=True)
        gitlab_api._reset_publish_access_cache()


def test_upload_continues_when_permission_probe_fails():
    gitlab_api._reset_publish_access_cache()

    def boom(method, path, **kwargs):
        raise RuntimeError("network down")

    def project_api(method, path, **kwargs):
        assert method == "PUT"
        return FakeResponse(201, {})

    apk = Path("/tmp/gl-upload-probe-fail.apk")
    apk.write_bytes(b"apk")
    try:
        with mock.patch.dict(os.environ, {"GITLAB_TOKEN": "t", "GITLAB_PROJECT_ID": "88812153"}), \
             mock.patch.object(gitlab_api, "instance_api", boom), \
             mock.patch.object(gitlab_api, "api", project_api):
            url = gitlab_api.upload_package_file(apk)
        assert url.endswith("gl-upload-probe-fail.apk")
    finally:
        apk.unlink(missing_ok=True)
        gitlab_api._reset_publish_access_cache()


def main():
    tests = [
        value
        for name, value in sorted(globals().items())
        if name.startswith("test_") and callable(value)
    ]
    for test in tests:
        test()
        print(f"ok  {test.__name__}")
    print(f"\n{len(tests)} tests passed")


if __name__ == "__main__":
    main()
