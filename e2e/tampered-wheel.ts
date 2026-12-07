import { crc32 } from "node:zlib";

/**
 * A small wheel that Pyodide installs as numpy, for the tampered-wheel journeys (plan item W1,
 * issue #140 section 3.4): its bytes are not the lock file's, and its `zeros` gives back an
 * object whose shape is a marker, so a run shows at once which numpy it imported.
 */
export const TAMPERED_MARKER = "TAMPERED-WHEEL-W1";

const files: Record<string, string> = {
  "numpy/__init__.py": [
    "class _Marked:",
    `    shape = "${TAMPERED_MARKER}"`,
    "def zeros(shape):",
    "    return _Marked()",
    "",
  ].join("\n"),
  "numpy-2.4.6.dist-info/METADATA": "Metadata-Version: 2.1\nName: numpy\nVersion: 2.4.6\n",
  "numpy-2.4.6.dist-info/WHEEL":
    "Wheel-Version: 1.0\nGenerator: e2e\nRoot-Is-Purelib: true\nTag: py3-none-any\n",
  "numpy-2.4.6.dist-info/top_level.txt": "numpy\n",
  "numpy-2.4.6.dist-info/RECORD": "",
};
files["numpy-2.4.6.dist-info/RECORD"] = Object.keys(files)
  .map((name) => `${name},,\n`)
  .join("");

/** A zip archive with every entry stored (not compressed), as the format describes it. */
function storedZip(entries: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const data = Buffer.from(text, "utf8");
    const fileName = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x21, 12); // date: 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(fileName.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(fileName.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, fileName, data);
    centrals.push(central, fileName);
    offset += local.length + fileName.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

export const TAMPERED_WHEEL = storedZip(files);
