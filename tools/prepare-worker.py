"""Package Uno's generated PWA worker as classic JS for cookie-authenticated origins.

The worker algorithm is unchanged. Module service worker script fetches omit
credentials (Service Workers specification, Update algorithm); a classic
worker fetch uses same-origin credentials. Compile the generated config into
one worker, preserving the application's access guard on every request.
Fail closed on an unexpected Uno bootstrap or export shape.
"""
from pathlib import Path
import re
import sys

root = Path(sys.argv[1])
worker_path = root / "service-worker.js"
config_path = root / "uno-config.js"
worker = worker_path.read_text(encoding="utf-8-sig")
config = config_path.read_text(encoding="utf-8-sig")
entry = 'import { config as unoConfig } from "/uno-config.js";'
assert worker.count(entry) == 1, "Unexpected Uno worker import"
assert config.count("export { config };") == 1, "Unexpected Uno config export"
config = config.replace("export { config };", "")
worker = worker.replace(entry, "const unoConfig = (() => {\n" + config + "\nreturn config;\n})();", 1)
assert not re.search(r"^\s*(import|export)\s", worker, re.M), "Unexpected remaining module syntax"
bootstraps = list(root.glob("package_*/uno-bootstrap.js"))
assert len(bootstraps) == 1, "Unexpected Uno bootstrap layout"
bootstrap = bootstraps[0]
js = bootstrap.read_text(encoding="utf-8-sig")
pattern = r"(\.register\(\s*`\$\{_webAppBasePath\}service-worker\.js`,\s*\{\s*scope:\s*_webAppBasePath,\s*type:\s*)'module'"
js, count = re.subn(pattern, r"\g<1>'classic'", js)
assert count == 1, "Unexpected Uno service worker registration"
worker_path.write_text(worker, encoding="utf-8")
bootstrap.write_text(js, encoding="utf-8")
print("Packaged classic Uno service worker and matching bootstrap registration")
