import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const dist = path.resolve('dist');

const checks = [
  { name: 'ключ виду sk-...', re: /sk-[A-Za-z0-9_-]{12,}/g },
  { name: 'Bearer-токен у коді', re: /Bearer\s+[A-Za-z0-9._~+/=-]{16,}/g },
  { name: 'Authorization у клієнті', re: /Authorization/g },
  { name: 'Bearer у клієнті', re: /\bBearer\b/g },
  { name: 'VITE_LLM_API_KEY', re: /VITE_LLM_API_KEY/g },
  { name: 'будь-який VITE_* секрет', re: /VITE_[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)[A-Z0-9_]*/g },
  { name: 'LLM_API_KEY у клієнті', re: /LLM_API_KEY/g },
  { name: 'серверний endpoint z.ai', re: /api\.z\.ai/g },
];

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(fullPath);
    else if (entry.isFile()) await scan(fullPath);
  }
}

const findings = [];

async function scan(filePath) {
  const text = await readFile(filePath, 'utf8');
  for (const check of checks) {
    check.re.lastIndex = 0;
    const matches = text.match(check.re);
    if (matches) {
      for (const match of matches) {
        findings.push({ file: path.relative(process.cwd(), filePath), check: check.name, sample: match.slice(0, 32) });
      }
    }
  }
}

try {
  await walk(dist);
} catch (error) {
  console.error('❌ Не вдалося прочитати dist/. Спочатку виконайте vite build.', error?.message || error);
  process.exit(1);
}

if (findings.length > 0) {
  console.error('❌ У dist/ знайдено те, чого не має бути в публічному бандлі:');
  for (const finding of findings) {
    console.error(`  - ${finding.file}: ${finding.check} (${finding.sample})`);
  }
  process.exit(1);
}

console.log('✅ dist/ не містить API-ключів або серверних змінних.');
