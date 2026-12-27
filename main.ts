import { fileURLToPath } from 'node:url';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  buildDossier,
  DossierError,
  DOSSIER_MAX_BYTES,
  DOSSIER_MAX_IMAGES,
  GAME_PATH_MAX_BYTES,
  INDEX_HTML_MAX_BYTES,
  type DossierCaps,
} from './vendor/makefun-game.ts';

/** The directory containing this program, not the caller's current directory. */
const projectDir = dirname(fileURLToPath(import.meta.url));

/**
 * The caps required by the make.fun packaging contract.  Keep these values
 * explicit: changing them changes the dossier accepted by the scorer.
 */
const dossierCaps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

// These exported limits document the vendor contract and make accidental
// changes to the requested caps visible during a local build.
const vendorLimits = {
  dossierMaxBytes: DOSSIER_MAX_BYTES,
  dossierMaxImages: DOSSIER_MAX_IMAGES,
  gamePathMaxBytes: GAME_PATH_MAX_BYTES,
  indexHtmlMaxBytes: INDEX_HTML_MAX_BYTES,
};

function copyPackageDirectory(name: 'game' | 'screenshots', outputDir: string): void {
  const source = join(projectDir, name);
  const destination = join(outputDir, name);
  // cpSync is part of Node's standard library and preserves the static tree;
  // buildDossier performs its own strict checks on the copied files.
  cpSync(source, destination, { recursive: true, force: true });
}

function build(): void {
  const outputDir = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
  mkdirSync(outputDir, { recursive: true });
  copyPackageDirectory('game', outputDir);
  copyPackageDirectory('screenshots', outputDir);
  const dossier = buildDossier(outputDir, dossierCaps);
  writeFileSync(join(outputDir, 'dossier.json'), dossier);
  // Keep this a concise, machine-friendly success line for local packaging.
  console.log(`BotArena package written to ${outputDir}/dossier.json`);
}

try {
  // Referencing the limits keeps the imported vendor contract explicit while
  // avoiding any runtime assumptions about its implementation details.
  if (vendorLimits.indexHtmlMaxBytes <= 0 || vendorLimits.gamePathMaxBytes <= 0) {
    throw new Error('Invalid makefun-game vendor limits');
  }
  build();
} catch (error: unknown) {
  if (error instanceof DossierError) {
    console.error(`Dossier refused: ${error.message}${error.limit === null ? '' : ` (limit: ${error.limit})`}`);
  } else {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Packaging failed: ${message}`);
  }
  process.exitCode = 1;
}
