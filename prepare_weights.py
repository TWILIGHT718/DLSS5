"""Build OpenDLSS-NR stage files from the known 310.8.0 weights resource."""
import hashlib
import json
from pathlib import Path
import re
import struct

ROOT = Path(__file__).resolve().parent
EXPECTED = "836f445d06ecd2e59bb9f17b84b91c143396fd76ccda1c9dc7fe81d5edd548f4"
with (ROOT / "nr-runtime.download").open("rb") as stream:
    stream.seek(18129248)
    payload = stream.read(147695410)
if hashlib.sha256(payload).hexdigest() != EXPECTED:
    raise ValueError("Unknown weights resource. Check container version and download.")
def u64(offset):
    return struct.unpack_from("<Q", payload, offset)[0]
if u64(0) != len(payload):
    raise ValueError("Invalid container length")
dest = ROOT / "weights"
(dest / "model").mkdir(parents=True, exist_ok=True)
stages, tensors = [], []
offset = 8
while offset < len(payload):
    length = u64(offset)
    offset += 8
    name = payload[offset:offset+length].decode("ascii")
    offset += length
    size = u64(offset)
    offset += 8
    count = u64(offset+8)
    match = re.fullmatch(r"block(\d+)\.layer(\d+)\.(layer|blend_scale)", name)
    if not match or size != 40 + count or u64(offset) != size:
        raise ValueError(name)
    block, layer = map(int, match.group(1, 2))
    # One tensor per buffer keeps every weight base naturally aligned.
    ident = f"tensor-{len(tensors):03}"
    file = ident + ".bin"
    data = memoryview(payload)[offset+20:offset+20+count]
    (dest / "model" / file).write_bytes(data)
    stages.append(dict(id=ident, file=file, packedByteLength=count, sha256=hashlib.sha256(data).hexdigest()))
    tensors.append(dict(name=name, block=block, layer=layer, parameter=match[3],
                        stage=ident, stageOffset=0, byteLength=count))
    offset += size
if len(tensors) != 153 or {t["block"] for t in tensors} != set(range(71)):
    raise ValueError("Incomplete graph")
manifest = dict(totals=dict(blockCount=71), sourceSha256=EXPECTED, stages=stages, tensors=tensors)
(dest / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
print(len(tensors), "tensors;", sum(t["byteLength"] for t in tensors), "bytes")
