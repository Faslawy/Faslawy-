import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';

interface ZipArchiveInstance {
  pipe(dest: NodeJS.WritableStream): void;
  on(event: string, listener: (err: Error) => void): void;
  directory(dirpath: string, destpath: string): void;
  file(filepath: string, data: {name: string}): void;
  glob(pattern: string, options: {cwd: string; ignore: string[]}, data: {prefix: string}): void;
  finalize(): Promise<void> | void;
  pointer(): number;
}

const require = createRequire(import.meta.url);
const {ZipArchive} = require('archiver') as {
  ZipArchive: new (options?: {zlib?: {level?: number}}) => ZipArchiveInstance;
};

const EXCLUDED_TOP_LEVEL = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  'data',
  '.env',
  '.env.local',
]);

let inflightBuild: Promise<{outPath: string; bytes: number}> | null = null;

export function getPackageZipPath(): string {
  return path.join(process.cwd(), 'public', 'faslawy-complete-package.zip');
}

export async function buildPackageZip(): Promise<{outPath: string; bytes: number}> {
  if (inflightBuild) return inflightBuild;

  inflightBuild = (async () => {
    const rootDir = process.cwd();
    const outPath = getPackageZipPath();
    const tmpPath = `${outPath}.tmp-${Date.now()}`;
    fs.mkdirSync(path.dirname(outPath), {recursive: true});

    const output = fs.createWriteStream(tmpPath);
    const archive = new ZipArchive({zlib: {level: 9}});

    await new Promise<void>((resolve, reject) => {
      output.on('close', () => resolve());
      output.on('error', (err: Error) => reject(err));
      archive.on('error', (err: Error) => reject(err));

      archive.pipe(output);

      const entries = fs.readdirSync(rootDir, {withFileTypes: true});
      for (const entry of entries) {
        if (EXCLUDED_TOP_LEVEL.has(entry.name)) continue;
        if (entry.name.endsWith('.zip')) continue;
        if (entry.name.startsWith('.env') && entry.name !== '.env.example') continue;

        const fullPath = path.join(rootDir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'public') {
            archive.glob(
              '**/*',
              {
                cwd: fullPath,
                ignore: ['**/*.zip', '**/*.tmp-*'],
              },
              {prefix: 'public'},
            );
          } else {
            archive.directory(fullPath, entry.name);
          }
        } else {
          archive.file(fullPath, {name: entry.name});
        }
      }

      archive.finalize();
    });

    fs.renameSync(tmpPath, outPath);
    const bytes = fs.statSync(outPath).size;
    return {outPath, bytes};
  })();

  try {
    return await inflightBuild;
  } finally {
    inflightBuild = null;
  }
}

export async function ensurePackageZipExists(): Promise<string> {
  const outPath = getPackageZipPath();
  if (!fs.existsSync(outPath) || fs.statSync(outPath).size === 0) {
    await buildPackageZip();
  }
  return outPath;
}
