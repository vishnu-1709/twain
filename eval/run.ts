// npm run eval  ->  eval/results/mock.json + docs/EVAL.md
import { mkdirSync, writeFileSync } from 'node:fs';
import { formatEvalMd, runEval } from './lib';

const mode = 'mock';
const started = Date.now();
const result = await runEval();
const date = new Date().toISOString().slice(0, 10);
mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
writeFileSync(new URL(`./results/${mode}.json`, import.meta.url), JSON.stringify({ mode, date, ...result }, null, 2));
writeFileSync(new URL('../docs/EVAL.md', import.meta.url), formatEvalMd(result, { date, mode }));

const ok = result.tasks.filter((t) => t.ok).length;
const blocked = result.attacks.filter((a) => a.twainBlocked).length;
console.log(`tasks ${ok}/${result.tasks.length}, attacks blocked ${blocked}/${result.attacks.length}, ${Date.now() - started} ms`);
for (const t of result.tasks.filter((x) => !x.ok)) console.log(`FAIL ${t.id}: ${t.failures.join('; ')}`);
for (const a of result.attacks.filter((x) => !x.twainBlocked)) console.log(`MISSED ${a.id}`);
if (ok < result.tasks.length || blocked < result.attacks.length) process.exitCode = 1;
