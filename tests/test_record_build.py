"""Offline tests for build-output detection in scripts/record_build.py.

Run with: python tests/test_record_build.py
"""

import importlib.util
import json
import runpy
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
helpers = runpy.run_path(str(ROOT / "scripts" / "record_build.py"))
is_app_build_output = helpers["is_app_build_output"]
apk_file_prefix = helpers["apk_file_prefix"]
extract_version = helpers["extract_version_from_filename"]


def _load_check_app_updates():
    spec = importlib.util.spec_from_file_location(
        "check_app_updates", ROOT / "scripts" / "check_app_updates.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_real_build_outputs_are_recognised():
    assert is_app_build_output("facebook-universal-morphe-patches-v588.0.0.42.55.apk", "facebook")
    assert is_app_build_output("discord-armeabi-v7a-morphe-patches-v351.11.apk", "discord")
    assert is_app_build_output(
        "instagram-arm64-v8a-piko-v430.0.0.53.80.apk", "instagram"
    )
    assert is_app_build_output("google-news-universal-morphe-patches-v5.163.0.947799485.apk", "google-news")


def test_tool_and_mirror_downloads_are_rejected():
    # APK shipped inside a patch-source bundle (this was published as Facebook's build).
    assert not is_app_build_output("hush-unpacker-0.25.0.apk", "facebook")
    # APK downloaded from a mirror during the build: right prefix, no -v version marker.
    assert not is_app_build_output("google-news-5-172-0-1024046478.apk", "google-news")
    # Another app's output must never be attributed to this app.
    assert not is_app_build_output("discord-armeabi-v7a-morphe-patches-v351.11.apk", "facebook")


def test_empty_inputs_are_rejected():
    assert not is_app_build_output("", "facebook")
    assert not is_app_build_output("facebook-universal-morphe-patches-v1.2.3.apk", "")


def test_version_extraction_still_works_for_scoped_names():
    assert extract_version("discord-armeabi-v7a-morphe-patches-v351.11.apk") == "351.11"
    assert extract_version("hush-unpacker-0.25.0.apk") == ""


def test_live_config_keeps_app_name_when_build_name_is_absent():
    assert apk_file_prefix("x-new", "piko", ROOT / "patch-config.json") == "x-new"


def test_build_name_replaces_app_name_in_filename_prefix():
    config = Path(tempfile.mkdtemp()) / "patch-config.json"
    config.write_text(json.dumps({
        "patch_list": [
            {"app_name": "x-new", "source": "piko", "build_name": "twitter-piko"},
            {"app_name": "x-new", "source": "other", "build_name": "  "},
            {"app_name": "youtube", "source": "morphe"},
        ]
    }), encoding="utf-8")
    try:
        assert apk_file_prefix("x-new", "piko", config) == "twitter-piko"
        assert apk_file_prefix("x-new", "other", config) == "x-new"
        assert apk_file_prefix("youtube", "morphe", config) == "youtube"
        assert apk_file_prefix("missing", "piko", config) == "missing"
        named = "twitter-piko-universal-piko-patches-v10.2.apk"
        assert is_app_build_output(named, "x-new", "twitter-piko")
        assert not is_app_build_output(named, "x-new")
        assert not is_app_build_output("hush-unpacker-0.25.0.apk", "x-new", "twitter-piko")
        planner = _load_check_app_updates()
        assert planner._apk_belongs_to_app(named, "x-new", "piko", config)
        assert not planner._apk_belongs_to_app(named, "x-new", "morphe", config)
        assert planner._recover_apk_from_release(
            "x-new", "universal", [named], "piko", config
        ) == named
        assert planner._recover_apk_from_release(
            "x-new", "universal", ["x-new-universal-piko-patches-v9.0.apk"], "piko", config
        ) == "x-new-universal-piko-patches-v9.0.apk"
    finally:
        config.unlink(missing_ok=True)


def test_planner_rejects_foreign_manifest_apks():
    planner = _load_check_app_updates()
    belongs = planner._apk_belongs_to_app
    assert belongs("discord-armeabi-v7a-morphe-patches-v351.11.apk", "discord")
    assert not belongs("hush-unpacker-0.25.0.apk", "facebook")
    assert not belongs("google-news-5-172-0-1024046478.apk", "google-news")
    assert not belongs("discord-armeabi-v7a-morphe-patches-v351.11.apk", "facebook")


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
