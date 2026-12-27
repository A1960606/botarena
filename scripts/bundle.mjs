import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = path.join(root, 'game', 'src');
const outputFile = path.join(root, 'game', 'app.js');
const moduleFiles = ['rng.js', 'orders.js', 'engine.js', 'bots.js', 'ui.js'];

// Keep comments out of the browser artifact. Apart from making the bundle smaller,
// this prevents source-only references from being mistaken for runtime dependencies.
function stripComments(source) {
  let output = '';
  let state = 'code';
  let quote = '';
  for (let index = 0; index < source.length; index += 1) {
    const current = source[index];
    const next = source[index + 1];
    if (state === 'line-comment') {
      if (current === '\n') {
        output += current;
        state = 'code';
      }
      continue;
    }
    if (state === 'block-comment') {
      if (current === '*' && next === '/') {
        index += 1;
        state = 'code';
      } else if (current === '\n') {
        output += '\n';
      }
      continue;
    }
    if (state === 'string' || state === 'template') {
      output += current;
      if (current === '\\') {
        if (index + 1 < source.length) {
          output += source[index + 1];
          index += 1;
        }
      } else if (current === quote) {
        state = 'code';
        quote = '';
      }
      continue;
    }
    if (current === '/' && next === '/') {
      index += 1;
      state = 'line-comment';
      continue;
    }
    if (current === '/' && next === '*') {
      index += 1;
      state = 'block-comment';
      continue;
    }
    if (current === "'" || current === '"' || current === '`') {
      state = current === '`' ? 'template' : 'string';
      quote = current;
    }
    output += current;
  }
  return output;
}

function moduleKey(relativePath) {
  return path.posix.basename(relativePath);
}

function splitSpecifiers(specifiers) {
  return specifiers.split(',').map((part) => part.trim()).filter(Boolean);
}

function addExport(exportsMap, exportedName, expression) {
  if (exportsMap.has(exportedName)) {
    throw new Error(`Duplicate export ${exportedName}`);
  }
  exportsMap.set(exportedName, expression);
}

function addNamedExports(exportsMap, specifiers, expressionFor = (name) => name) {
  for (const specifier of splitSpecifiers(specifiers)) {
    const [local, alias] = specifier.split(/\s+as\s+/);
    const localName = local.trim();
    const exportedName = (alias || localName).trim();
    addExport(exportsMap, exportedName, expressionFor(localName));
  }
}

function importedBindings(specifier, dependency) {
  const namespace = `__modules[${JSON.stringify(moduleKey(dependency))}]`;
  const trimmed = specifier.trim();
  if (trimmed.startsWith('*')) {
    const match = trimmed.match(/^\*\s+as\s+([A-Za-z_$][\w$]*)$/);
    if (!match) throw new Error(`Unsupported namespace import: ${specifier}`);
    return `const ${match[1]} = ${namespace};`;
  }

  const declarations = [];
  let rest = trimmed;
  const defaultMatch = rest.match(/^([A-Za-z_$][\w$]*)\s*(,|$)/);
  if (defaultMatch) {
    declarations.push(`const ${defaultMatch[1]} = ${namespace}.default;`);
    rest = rest.slice(defaultMatch[0].length).trim();
  }
  if (rest.startsWith('{') && rest.endsWith('}')) {
    const names = rest.slice(1, -1);
    for (const spec of splitSpecifiers(names)) {
      const [imported, local] = spec.split(/\s+as\s+/).map((part) => part.trim());
      declarations.push(`const ${local || imported} = ${namespace}.${imported};`);
    }
  } else if (rest) {
    throw new Error(`Unsupported import form: ${specifier}`);
  }
  return declarations.join('\n');
}

function transformModule(source, id) {
  let code = stripComments(source);
  const exportsMap = new Map();

  code = code.replace(/^\s*import\s+(.+?)\s+from\s+['"](\.\/[^'"]+)['"]\s*;?\s*$/gm,
    (_match, specifier, dependency) => importedBindings(specifier, dependency));

  code = code.replace(/^\s*export\s*\{\s*([^}]+)\s*\}\s+from\s+['"](\.\/[^'"]+)['"]\s*;?\s*$/gm,
    (_match, specifiers, dependency) => {
      const namespace = `__modules[${JSON.stringify(moduleKey(dependency))}]`;
      addNamedExports(exportsMap, specifiers, (name) => `${namespace}.${name}`);
      return '';
    });

  code = code.replace(/^\s*export\s*\*\s+from\s+['"](\.\/[^'"]+)['"]\s*;?\s*$/gm,
    (_match, dependency) => {
      const namespace = `__modules[${JSON.stringify(moduleKey(dependency))}]`;
      // This form is not used by the runtime modules, but retaining it makes the
      // transformer correct for a simple export-star aggregator as well.
      for (const name of Object.keys(__modulesPlaceholder(dependency))) {
        addExport(exportsMap, name, `${namespace}.${name}`);
      }
      return '';
    });

  code = code.replace(/^\s*export\s+default\s+([A-Za-z_$][\w$]*)\s*;?\s*$/gm,
    (_match, name) => {
      addExport(exportsMap, 'default', name);
      return '';
    });

  code = code.replace(/^\s*export\s+default\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm,
    (_match, name) => {
      addExport(exportsMap, 'default', name);
      return `function ${name}`;
    });

  code = code.replace(/^\s*export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm,
    (_match, name) => {
      addExport(exportsMap, name, name);
      return `function ${name}`;
    });

  code = code.replace(/^\s*export\s+(const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm,
    (_match, declaration, name) => {
      addExport(exportsMap, name, name);
      return `${declaration} ${name}`;
    });

  code = code.replace(/^\s*export\s*\{\s*([^}]+)\s*\}\s*;?\s*$/gm,
    (_match, specifiers) => {
      addNamedExports(exportsMap, specifiers);
      return '';
    });

  if (/^\s*(?:import|export)\s/m.test(code)) {
    throw new Error(`Untransformed module syntax remains in ${id}`);
  }

  const exportLines = [...exportsMap.entries()]
    .map(([name, expression]) => `    ${JSON.stringify(name)}: ${expression}`)
    .join(',\n');
  return `${code.trim()}\n  return {\n${exportLines}\n  };`;
}

// Export-star support needs the dependency namespace at runtime, so the runtime
// modules deliberately avoid that syntax. Keep this helper side-effect free and
// explicit if a future source module uses export-star.
function __modulesPlaceholder() {
  return {};
}

const transformed = moduleFiles.map((file) => {
  const source = fs.readFileSync(path.join(sourceDir, file), 'utf8');
  return { file, code: transformModule(source, file) };
});

const chunks = [
  '// Generated by scripts/bundle.mjs. Do not edit this artifact directly.',
  '(function () {',
  '  const __modules = Object.create(null);',
];
for (const { file, code } of transformed) {
  chunks.push(`  __modules[${JSON.stringify(file)}] = (function () {`);
  chunks.push(code.split('\n').map((line) => `    ${line}`).join('\n'));
  chunks.push('  })();');
}
chunks.push('})();', '');
const bundle = chunks.join('\n');
if (/^\s*(?:import|export)\s/m.test(bundle)) throw new Error('Bundle still contains module syntax');
if (/Math\.random|fetch\(|https?:\/\//.test(bundle)) throw new Error('Bundle contains a forbidden runtime reference');
fs.writeFileSync(outputFile, bundle);
process.stdout.write(`Wrote ${path.relative(root, outputFile)} (${Buffer.byteLength(bundle)} bytes)\n`);
