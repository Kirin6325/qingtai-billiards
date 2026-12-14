"""Copy an official GitHub APK into the matching Gitee release."""

import hashlib
import json
import os
import re
import time
import urllib.error
import urllib.request
import uuid


GITHUB = "https://api.github.com/repos/Kirin6325/qingtai-billiards"
GITEE = "https://gitee.com/api/v5/repos/gsn6325/qingtai-billiards"
MAX_APK_BYTES = 32 * 1024 * 1024
MARKER = re.compile(r"^<!-- qingtai-apk: [0-9]+ [a-f0-9]{64} -->(?=\r?$)", re.MULTILINE)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, newurl):
        return None


def request(url, limit, method="GET", body=None, headers=None):
    req = urllib.request.Request(url, data=body, method=method, headers=headers or {})
    # Writes carry the release token in the body. Redirects may only be followed for reads.
    allow_redirects = body is None and not req.has_header("Authorization")
    opener = urllib.request.build_opener() if allow_redirects else urllib.request.build_opener(NoRedirect())
    # Gitee can time out during TLS negotiation from hosted runners.
    # Only replay reads and the identical release metadata update. Never
    # replay creation or file uploads after an ambiguous response.
    attempts = 4 if method in ("GET", "PATCH") else 1
    for attempt in range(attempts):
        try:
            with opener.open(req, timeout=12 if attempts > 1 else 25) as response:
                data = response.read(limit + 1)
            break
        except urllib.error.HTTPError:
            raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if attempt + 1 == attempts:
                raise
            time.sleep(2 ** attempt)
    if len(data) > limit:
        raise ValueError("Response exceeded the expected size")
    return data


def read_json(url, headers=None):
    return json.loads(request(url, 512 * 1024, headers=headers))


def gitee_write(path, method, fields):
    token = os.environ["GITEE_TOKEN"]
    body = json.dumps(dict(fields, access_token=token)).encode()
    return json.loads(request(GITEE + path, 512 * 1024, method, body, {"Content-Type": "application/json"}))


def upload_apk(release_id, name, apk):
    token = os.environ["GITEE_TOKEN"]
    boundary = uuid.uuid4().hex
    prefix = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"access_token\"\r\n\r\n{token}\r\n"
              f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\n"
              "Content-Type: application/vnd.android.package-archive\r\n\r\n")
    body = prefix.encode() + apk + f"\r\n--{boundary}--\r\n".encode()
    request(f"{GITEE}/releases/{release_id}/attach_files", 512 * 1024, "POST", body,
            {"Content-Type": f"multipart/form-data; boundary={boundary}"})


def verify_mirror(url, expected_size, expected_hash, retry):
    for attempt in range(4 if retry else 1):
        try:
            data = request(url, expected_size)
        except (OSError, ValueError):
            if not retry or attempt == 3:
                raise
            time.sleep(2 ** attempt)
        else:
            if len(data) != expected_size or hashlib.sha256(data).hexdigest() != expected_hash:
                raise ValueError("The Gitee APK differs from the GitHub release; existing files were preserved")
            return


def sync(tag):
    if tag and not re.fullmatch(r"v\d+\.\d+\.\d+", tag):
        raise ValueError("Expected a release tag such as v0.3.1")
    headers = {"Accept": "application/vnd.github+json"}
    github_token = os.environ.get("GH_TOKEN")
    if github_token:
        headers["Authorization"] = f"Bearer {github_token}"
    release = read_json(GITHUB + "/releases/" + (f"tags/{tag}" if tag else "latest"), headers)
    tag = release["tag_name"]
    if release["draft"] or release["prerelease"] or not re.fullmatch(r"v\d+\.\d+\.\d+", tag):
        raise ValueError("Only official Qingtai releases can be synchronized")
    name = f"Qingtai-{tag[1:]}.apk"
    asset = next(item for item in release["assets"] if item["name"] == name and item["state"] == "uploaded")
    size = asset["size"]
    digest = asset.get("digest", "")
    if not isinstance(size, int) or not 0 < size <= MAX_APK_BYTES or not re.fullmatch(r"sha256:[a-f0-9]{64}", digest or ""):
        raise ValueError("The GitHub asset has missing or invalid verification data")
    expected_hash = digest[7:]

    try:
        mirror = read_json(f"{GITEE}/releases/tags/{tag}")
    except urllib.error.HTTPError as error:
        if error.code != 404:
            raise
        mirror = None
    if mirror is None:
        mirror = gitee_write("/releases", "POST", {"tag_name": tag, "target_commitish": "main",
                             "name": release["name"] or tag, "body": release["body"] or "", "prerelease": False})
    if not isinstance(mirror, dict) or "id" not in mirror:
        raise ValueError(f"Gitee did not return a release ID for {tag}")
    release_id = int(mirror["id"])
    if mirror.get("prerelease"):
        raise ValueError("The matching Gitee release is a prerelease")
    files = read_json(f"{GITEE}/releases/{release_id}/attach_files")
    needs_upload = not any(item["name"] == name for item in files)
    if needs_upload:
        source = f"https://github.com/Kirin6325/qingtai-billiards/releases/download/{tag}/{name}"
        apk = request(source, size)
        if len(apk) != size or hashlib.sha256(apk).hexdigest() != expected_hash:
            raise ValueError("The downloaded GitHub APK does not match its checksum")
        upload_apk(release_id, name, apk)

    destination = f"https://gitee.com/gsn6325/qingtai-billiards/releases/download/{tag}/{name}"
    verify_mirror(destination, size, expected_hash, needs_upload)
    marker = f"<!-- qingtai-apk: {size} {expected_hash} -->"
    body = mirror.get("body") or ""
    if MARKER.findall(body) != [marker]:
        body = MARKER.sub("", body).rstrip()
        gitee_write(f"/releases/{release_id}", "PATCH", {
            "tag_name": tag, "name": mirror.get("name") or tag, "body": f"{body}\n\n{marker}".lstrip("\n"),
            "prerelease": False,
        })
    confirmed = read_json(f"{GITEE}/releases/tags/{tag}")
    if MARKER.findall(confirmed.get("body") or "") != [marker]:
        raise ValueError("The public Gitee release does not contain the expected checksum")
    print(f"Verified public Gitee release: {tag} ({name}, {size} bytes, SHA-256 {expected_hash})")


if __name__ == "__main__":
    try:
        sync(os.environ.get("RELEASE_TAG", ""))
    except urllib.error.HTTPError as failure:
        error = failure.read(1800).decode(errors="replace")
        for secret in (os.environ.get("GITEE_TOKEN"), os.environ.get("GH_TOKEN")):
            if secret:
                error = error.replace(secret, "***")
        raise SystemExit(f"{failure.code} from {failure.url.split('?')[0]}: {error}") from None
