// The CJS entries need their own .d.cts so TypeScript's node16/nodenext resolution sees
// CommonJS types for `require` (otherwise the package "masquerades as ESM").
import { copyFileSync, existsSync } from 'node:fs';

for (const name of ['index', 'auto', 'element']) {
  const from = `dist/${name}.d.ts`;
  if (!existsSync(from)) throw new Error(`missing ${from}`);
  copyFileSync(from, `dist/${name}.d.cts`);
}
