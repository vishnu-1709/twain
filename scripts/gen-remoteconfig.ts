// Writes firebase/remoteconfig.template.json from the local prompt defaults.
// Run: npx tsx scripts/gen-remoteconfig.ts
import { writeFileSync } from 'node:fs';
import { remoteConfigTemplate } from '../extension/src/ai/prompts';

writeFileSync('firebase/remoteconfig.template.json', `${JSON.stringify(remoteConfigTemplate(), null, 2)}\n`);
console.log('wrote firebase/remoteconfig.template.json');
