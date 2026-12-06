"""GitLab API helpers for the Morphe-AutoBuilds mirror.

Uses the GitLab Releases API + Generic Package Registry to replicate the
GitHub 'latest' release flow:

- Built APKs are uploaded to the generic package ``morphe-apks`` (version
  ``latest``); re-uploading the same filename overwrites it.
- The ``latest`` Git tag is moved to the current commit each publish and the
  ``latest`` Release is created/updated with asset links pointing at the
  package files.

Auth: ``GITLAB_RELEASE_TOKEN`` (project access token with the ``api`` scope
and the Developer, Maintainer, or Owner role). A Guest/Reporter token, or one
with only ``read_api``, can read this public project and still gets HTTP 403
on package upload.
Project: ``CI_PROJECT_ID`` (auto-provided by GitLab CI) or ``GITLAB_PROJECT_ID``.
"""
import logging
import os
import re
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

import requests

PACKAGE_NAME = "morphe-apks"
PACKAGE_VERSION = "latest"
RELEASE_TAG = "latest"

_log = logging.getLogger(__name__)

# Retry transient failures (5xx, 429, network errors)
RETRYABLE_STATUS = {429, 500, 502, 503, 504}
MAX_RETRIES = 3


def _base() -> str:
    return os.environ.get("CI_API_V4_URL", "https://gitlab.com/api/v4").rstrip("/")


def _project() -> str:
    pid = os.environ.get("GITLAB_PROJECT_ID") or os.environ.get("CI_PROJECT_ID")
    if not pid:
        raise RuntimeError("GITLAB_PROJECT_ID (or CI_PROJECT_ID) is not set")
    return pid


def _headers() -> Dict[str, str]:
    token = os.environ.get("GITLAB_RELEASE_TOKEN") or os.environ.get("GITLAB_TOKEN")
    if not token:
        raise RuntimeError(
            "No GitLab token: set GITLAB_RELEASE_TOKEN (project access token, api scope)"
        )
    return {"PRIVATE-TOKEN": token}


def _request(method: str, url: str, **kwargs: Any) -> requests.Response:
    headers = _headers()
    headers.update(kwargs.pop("headers", {}))
    last_exc = None
    for attempt in range(MAX_RETRIES):
        try:
            r = requests.request(method, url, headers=headers, timeout=120, **kwargs)
            if r.status_code in RETRYABLE_STATUS and attempt < MAX_RETRIES - 1:
                wait = (attempt + 1) * 10
                _log.warning(
                    f"GitLab {r.status_code} on {method} {url}, retrying in {wait}s "
                    f"(attempt {attempt + 1})"
                )
                time.sleep(wait)
                continue
            return r
        except (requests.exceptions.Timeout, requests.exceptions.ConnectionError) as e:
            last_exc = e
            if attempt < MAX_RETRIES - 1:
                wait = (attempt + 1) * 10
                _log.warning(f"GitLab network error on {method} {url}: {e}, retrying in {wait}s")
                time.sleep(wait)
                continue
            raise
    if last_exc:
        raise last_exc
    return r


def api(method: str, path: str, **kwargs: Any) -> requests.Response:
    return _request(method, f"{_base()}/projects/{_project()}{path}", **kwargs)


def instance_api(method: str, path: str, **kwargs: Any) -> requests.Response:
    """Call a GitLab API path that is not under ``/projects/:id``."""
    if not path.startswith("/"):
        path = "/" + path
    return _request(method, f"{_base()}{path}", **kwargs)


# Developer (30) is the minimum role that can push to the package registry.
_MIN_PUBLISH_ACCESS = 30
_ROLE_NAMES = {
    0: "not a member",
    10: "Guest",
    20: "Reporter",
    30: "Developer",
    40: "Maintainer",
    50: "Owner",
}
_WRITE_SCOPES = {"api", "write_package_registry"}
_PROJECT_BOT = re.compile(r"project_(\d+)_bot")
_UNCHECKED = object()
_publish_block_reason: Any = _UNCHECKED

_UPLOAD_403_HINT = (
    "GitLab authenticated the token and then refused the upload. "
    "Reads of this project still succeed for a Guest or Reporter, and for a token "
    "whose only scope is read_api, because the project is public. "
    "Publishing a package requires the Developer role or higher and the api scope. "
    "A package protection rule (Settings → Packages and registries → Protected packages) "
    "also returns 403 when the token's role is below that rule's minimum access level "
    "for push. Deploy tokens cannot push a protected package."
)


def _reset_publish_access_cache() -> None:
    global _publish_block_reason
    _publish_block_reason = _UNCHECKED


def _member_access_level(project: Optional[Dict[str, Any]]) -> Optional[int]:
    """Highest project/group access level, or 0 when the payload says non-member.

    Returns None when the payload does not include a permissions block (the
    anonymous project view), so a missing field is not treated as a refusal.
    """
    if not project or "permissions" not in project:
        return None
    perms = project.get("permissions") or {}
    levels: List[int] = []
    explicit = False
    for key in ("project_access", "group_access"):
        if key not in perms:
            continue
        explicit = True
        block = perms.get(key)
        if isinstance(block, dict) and block.get("access_level") is not None:
            levels.append(int(block["access_level"]))
    if levels:
        return max(levels)
    if explicit:
        return 0
    return None


def publish_access_problem(
    user: Optional[Dict[str, Any]],
    token_info: Optional[Dict[str, Any]],
    project: Optional[Dict[str, Any]],
    project_id: str,
) -> Optional[str]:
    """Explain why this token cannot upload a package, or None if it looks able to.

    ``user`` is ``GET /user``, ``token_info`` is ``GET /personal_access_tokens/self``,
    and ``project`` is ``GET /projects/:id``. Pass None for any response that was
    not HTTP 200.
    """
    reasons: List[str] = []
    username = str((user or {}).get("username") or "this token")
    path = str((project or {}).get("path_with_namespace") or project_id)

    bot = _PROJECT_BOT.match(username)
    if bot and bot.group(1) != str(project_id):
        reasons.append(
            f"This is a project access token for GitLab project {bot.group(1)}, "
            f"not for {path} ({project_id})"
        )

    level = _member_access_level(project)
    if level is not None and level < _MIN_PUBLISH_ACCESS:
        if level == 0:
            reasons.append(f"{username} is not a member of {path}")
        else:
            role = _ROLE_NAMES.get(level, f"access level {level}")
            reasons.append(
                f"{username} is {role} on {path}; publishing packages requires "
                f"the Developer role or higher"
            )

    scopes: Optional[List[str]] = None
    if token_info and isinstance(token_info.get("scopes"), list) and token_info["scopes"]:
        scopes = [str(scope) for scope in token_info["scopes"]]
    if scopes is not None and not (_WRITE_SCOPES & set(scopes)):
        listed = ", ".join(scopes)
        reasons.append(
            f"Token scopes are {listed}; uploading a package requires the api scope"
        )

    if not reasons:
        return None

    return (
        "GitLab package upload was refused (403 Forbidden). "
        + " ".join(sentence if sentence.endswith(".") else sentence + "." for sentence in reasons)
        + " Reads succeed because this project is public, so a token that cannot "
        "publish still passes the release health check. "
        f"On {path}, open Settings → Access tokens and create a token with role "
        "Developer (Maintainer if the morphe-apks package is protected) and the "
        "api scope, then store it in the GITLAB_TOKEN GitHub Actions secret."
    )


def _json_dict(response: requests.Response) -> Optional[Dict[str, Any]]:
    if response.status_code != 200:
        return None
    try:
        body = response.json()
    except ValueError:
        return None
    return body if isinstance(body, dict) else None


def _probe_publish_access() -> Optional[str]:
    project_id = _project()
    user_r = instance_api("GET", "/user")
    if user_r.status_code == 401:
        return (
            "GitLab rejected GITLAB_TOKEN (401 Unauthorized on GET /user). "
            "The secret is missing, expired, or revoked. Create a project access "
            f"token for project {project_id} with the api scope and the Developer "
            "role or higher, and store it in the GITLAB_TOKEN GitHub Actions secret."
        )
    token_r = instance_api("GET", "/personal_access_tokens/self")
    project_r = api("GET", "")
    if project_r.status_code == 404:
        return (
            f"GitLab project {project_id} was not found. "
            "Check GITLAB_PROJECT_ID. The publish workflows use 88812153 "
            "(Grininja/community-builds)."
        )
    return publish_access_problem(
        _json_dict(user_r),
        _json_dict(token_r),
        _json_dict(project_r),
        project_id,
    )


def ensure_can_publish() -> None:
    """Raise before uploading when this token is not allowed to publish packages."""
    global _publish_block_reason
    if _publish_block_reason is _UNCHECKED:
        try:
            _publish_block_reason = _probe_publish_access()
        except Exception as exc:
            _log.warning(f"Could not check GitLab publish permissions: {exc}")
            _publish_block_reason = None
        else:
            if _publish_block_reason:
                _log.error(_publish_block_reason)
            else:
                _log.info("GitLab token can publish packages")
    if _publish_block_reason:
        raise RuntimeError(_publish_block_reason)


# ---------------------------------------------------------------------------
# Generic package registry
# ---------------------------------------------------------------------------

def package_file_url(filename: str,
                     package: str = PACKAGE_NAME,
                     version: str = PACKAGE_VERSION) -> str:
    return (f"{_base()}/projects/{_project()}/packages/generic/"
            f"{package}/{version}/{filename}")


def safe_filename(name: str) -> str:
    """Make a filename acceptable to the GitLab generic package registry.

    GitLab rejects names containing characters like parentheses
    (HTTP 400 "file_name is invalid"). Keep names readable: turn '('
    into '-', drop ')', and strip anything outside [A-Za-z0-9._-].
    """
    name = name.replace("(", "-").replace(")", "")
    safe = "".join(c for c in name if c.isascii() and (c.isalnum() or c in "._-"))
    return safe or "file"


def upload_package_file(apk_path: str | Path,
                        package: str = PACKAGE_NAME,
                        version: str = PACKAGE_VERSION) -> str:
    """Upload an APK to the generic package registry. Returns the download URL."""
    ensure_can_publish()
    apk_path = Path(apk_path)
    # GitLab rejects some filename characters (400 file_name is invalid);
    # upload under the sanitized name so the PUT succeeds.
    safe_name = safe_filename(apk_path.name)
    url = package_file_url(safe_name, package, version)
    _log.info(f"Uploading {apk_path.name} to GitLab package registry...")
    with apk_path.open("rb") as f:
        r = api(
            "PUT",
            f"/packages/generic/{package}/{version}/{safe_name}",
            data=f,
            headers={"Content-Type": "application/octet-stream"},
        )
    if r.status_code not in (200, 201):
        detail = (r.text or "")[:300]
        if r.status_code == 403:
            detail = f"{detail}. {_UPLOAD_403_HINT}"
        raise RuntimeError(f"Package upload failed ({r.status_code}): {detail}")
    _log.info(f"Uploaded: {url}")
    return url


def list_package_files() -> List[Dict[str, Any]]:
    """List all files in the morphe-apks generic package."""
    files: List[Dict[str, Any]] = []
    page = 1
    while True:
        r = api("GET", f"/packages/{_package_id()}/package_files?per_page=100&page={page}")
        r.raise_for_status()
        batch = r.json()
        files.extend(batch)
        if len(batch) < 100:
            break
        page += 1
    return files


def _package_id() -> int:
    """Get the package ID for morphe-apks (cached; it never changes)."""
    global _cached_package_id
    if _cached_package_id is not None:
        return _cached_package_id
    r = api("GET", "/packages?package_name=morphe-apks&per_page=1")
    r.raise_for_status()
    pkgs = r.json()
    if pkgs:
        _cached_package_id = int(pkgs[0]["id"])
        return _cached_package_id
    raise RuntimeError("morphe-apks package not found")


_cached_package_id: Optional[int] = None


def dedupe_package_files() -> int:
    """Collapse duplicate package-file entries, keeping the newest copy per name.

    The GitLab generic registry accepts repeated uploads of the same filename as
    separate entries instead of replacing them, so a few hundred publishes leave
    hundreds of duplicate rows behind (observed: 495 rows for 149 unique files).
    Only the newest entry per name is kept: that is the last upload, i.e. the
    current APK bytes.
    """
    files = list_package_files()
    newest: Dict[str, Dict[str, Any]] = {}
    for f in files:
        name = f.get("file_name", "")
        if not name:
            continue
        current = newest.get(name)
        if current is None or int(f.get("id") or 0) > int(current.get("id") or 0):
            newest[name] = f
    deleted = 0
    package_id = _package_id()
    for f in files:
        name = f.get("file_name", "")
        keep = newest.get(name)
        if not keep or f.get("id") == keep.get("id"):
            continue
        r = api("DELETE", f"/packages/{package_id}/package_files/{f['id']}")
        if r.status_code in (200, 204, 404):
            deleted += 1
        else:
            _log.warning(
                f"Could not delete duplicate package file {name} (id {f.get('id')}): "
                f"{r.status_code}"
            )
    if deleted:
        _log.info(f"Removed {deleted} duplicate package file entr(ies)")
    return deleted


def delete_package_file(filename: str,
                        package: str = PACKAGE_NAME,
                        version: str = PACKAGE_VERSION) -> bool:
    r = api("DELETE", f"/packages/generic/{package}/{version}/{filename}")
    if r.status_code in (200, 204):
        _log.info(f"Deleted package file {filename}")
        return True
    if r.status_code == 404:
        _log.info(f"Package file {filename} not found (already gone)")
        return True
    _log.warning(f"Could not delete package file {filename}: {r.status_code} {r.text[:200]}")
    return False


def download_package_file(filename: str, dest: str | Path,
                          package: str = PACKAGE_NAME,
                          version: str = PACKAGE_VERSION) -> Optional[Path]:
    url = package_file_url(filename, package, version)
    r = api("GET", f"/packages/generic/{package}/{version}/{filename}", stream=True)
    if r.status_code == 404:
        return None
    r.raise_for_status()
    dest = Path(dest)
    with dest.open("wb") as f:
        for chunk in r.iter_content(chunk_size=1024 * 256):
            f.write(chunk)
    return dest


# ---------------------------------------------------------------------------
# Releases
# ---------------------------------------------------------------------------

def move_tag(tag: str, ref: str) -> None:
    """Point (or create) a tag at ref, deleting the old one first."""
    r = api("DELETE", f"/repository/tags/{tag}")
    if r.status_code not in (200, 204, 404):
        raise RuntimeError(f"Could not delete tag {tag}: {r.status_code} {r.text[:200]}")
    r = api("POST", "/repository/tags", json={"tag_name": tag, "ref": ref})
    if r.status_code not in (200, 201):
        raise RuntimeError(f"Could not create tag {tag}: {r.status_code} {r.text[:200]}")
    _log.info(f"Tag '{tag}' now points at {ref[:8]}")


def ensure_release(
    tag: str,
    name: str,
    description: str,
    ref: str,
    move_tag_existing: bool = False,
) -> Dict[str, Any]:
    """Create the release if missing, else update only its name/description.

    Deleting and recreating a tag deletes the GitLab release attached to it and
    wipes every asset link, which is how a single-app publish could remove all
    the other apps (and, if the run died mid-way, the whole release). So an
    existing tag is left alone by default; only a missing tag is created.
    ``move_tag_existing=True`` restores the old destructive behaviour and is
    reserved for explicit maintenance.
    """
    tag_exists = api("GET", f"/repository/tags/{tag}").status_code == 200
    if not tag_exists:
        r = api("POST", "/repository/tags", json={"tag_name": tag, "ref": ref})
        if r.status_code not in (200, 201):
            raise RuntimeError(f"Could not create tag {tag}: {r.status_code} {r.text[:200]}")
        _log.info(f"Created tag '{tag}' at {ref[:8]}")
    elif move_tag_existing:
        move_tag(tag, ref)

    r = api("GET", f"/releases/{tag}")
    if r.status_code == 200:
        r = api("PUT", f"/releases/{tag}",
                json={"name": name, "description": description})
        r.raise_for_status()
        _log.info(f"Updated release '{tag}' (tag untouched)")
        return r.json()
    r = api("POST", "/releases",
            json={"name": name, "tag_name": tag, "description": description})
    r.raise_for_status()
    _log.info(f"Created release '{tag}'")
    return r.json()


def list_asset_links(tag: str, retries: int = 3) -> List[Dict[str, Any]]:
    # The /releases/{tag}/assets/links endpoint is broken (returns []).
    # Get links from the release object instead, which includes them.
    # GitLab's API has consistency lag: right after a release is updated,
    # GET /releases/{tag} may return stale data with 0 links. Retry with
    # backoff before falling back, to avoid acting on incomplete data.
    for attempt in range(retries):
        try:
            r = api("GET", f"/releases/{tag}")
            if r.status_code == 404:
                return []
            r.raise_for_status()
            release = r.json()
            links = release.get("assets", {}).get("links", [])
            if links:
                return links
            # Empty links: might be consistency lag, retry unless last attempt
            if attempt < retries - 1:
                _log.warning(
                    f"Got 0 asset links for '{tag}' (attempt {attempt + 1}/{retries}), "
                    f"retrying after delay (possible API consistency lag)"
                )
                time.sleep(2 * (attempt + 1))
        except Exception as e:
            if attempt < retries - 1:
                _log.warning(f"list_asset_links attempt {attempt + 1} failed: {e}, retrying")
                time.sleep(2 * (attempt + 1))
            pass
    # Fallback to the direct endpoint
    links = []
    page = 1
    while True:
        r = api("GET", f"/releases/{tag}/assets/links?per_page=100&page={page}")
        if r.status_code == 404:
            return links
        r.raise_for_status()
        batch = r.json()
        links.extend(batch)
        if len(batch) < 100:
            break
        page += 1
    return links


def replace_asset_links(tag: str, assets: List[tuple]) -> None:
    """Replace all asset links on a release. assets = [(name, url), ...]."""
    for link in list_asset_links(tag):
        r = api("DELETE", f"/releases/{tag}/assets/links/{link['id']}")
        if r.status_code not in (200, 204, 404):
            _log.warning(f"Could not delete asset link {link['name']}: {r.status_code}")
    for name, url in assets:
        r = api("POST", f"/releases/{tag}/assets/links",
                json={"name": name, "url": url, "link_type": "package"})
        if r.status_code not in (200, 201):
            raise RuntimeError(f"Could not create asset link {name}: {r.status_code} {r.text[:200]}")
    _log.info(f"Set {len(assets)} asset links on release '{tag}'")


def delete_asset_link(tag: str, link_id: int) -> bool:
    r = api("DELETE", f"/releases/{tag}/assets/links/{link_id}")
    return r.status_code in (200, 204, 404)
