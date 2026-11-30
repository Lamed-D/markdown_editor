/**
 * electron-builder "sign" hook for Windows (`win.signtoolOptions.sign`). There is no code-signing
 * certificate, so nothing is signed; the hook exists because it runs right after electron-builder
 * has written the exe's version resource:
 *
 * electron-builder (resedit) always writes the ProductVersion string as four parts ("0.1.1.0"),
 * which is what Explorer's Properties → Details shows as the product version. This puts the
 * package.json version back ("0.1.1"). The numeric file / product version fields stay four-part:
 * Windows defines them that way, and Explorer's "File version" row always shows all four.
 */
const { readFile, writeFile } = require('fs/promises');
const path = require('path');

/** @param {{ path: string }} config @param {{ appInfo: { version: string, productFilename: string } }} packager */
exports.default = async function sign(config, packager) {
  const file = config.path;
  if (path.basename(file).toLowerCase() !== `${packager.appInfo.productFilename}.exe`.toLowerCase()) return;
  const resedit = require('resedit');
  const executable = resedit.NtExecutable.from(await readFile(file));
  const res = resedit.NtExecutableResource.from(executable);
  const [vi] = resedit.Resource.VersionInfo.fromEntries(res.entries);
  if (!vi) return;
  const version = packager.appInfo.version;
  const langs = vi.getAllLanguagesForStringValues();
  if (langs.every((lang) => vi.getStringValues(lang).ProductVersion === version)) return;
  for (const lang of langs) vi.setStringValues(lang, { ProductVersion: version });
  vi.outputToResourceEntries(res.entries);
  res.outputResource(executable);
  await writeFile(file, Buffer.from(executable.generate()));
};
