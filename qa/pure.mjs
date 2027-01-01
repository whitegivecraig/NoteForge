// Pure-function test runner (modularized under qa/pure/).
import { checks } from "./pure/env.mjs";
import { runV1Core } from "./pure/v1_core.mjs";
import { runV1Vocab } from "./pure/v1_vocab.mjs";
import { runV13V15 } from "./pure/v13_v15.mjs";
import { runV20 } from "./pure/v20.mjs";
import { runV23 } from "./pure/v23.mjs";
import { runV24ReaderPerf } from "./pure/v24_reader_perf.mjs";
import { runV24UserStateMerge } from "./pure/v24_user_state_merge.mjs";
import { runV25 } from "./pure/v25.mjs";
import { runVisualEffects } from "./pure/visual_effects.mjs";
import { runVocabMastery } from "./pure/vocab_mastery.mjs";
import "./pure/v25_language.mjs";
import "./pure/v25_narrative.mjs";
import "./pure/v25_qr.mjs";

await runV1Core();
await runV1Vocab();
await runV13V15();
await runV20();
await runV23();
await runV24ReaderPerf();
await runV24UserStateMerge();
await runV25();
await runVisualEffects();
await runVocabMastery();

const failed = checks.filter((item) => !item.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} pure checks passed.`);
if (failed.length > 0) process.exit(1);
