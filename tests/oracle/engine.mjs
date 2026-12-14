import { createInterface } from 'node:readline';
import { loadEngine } from '@bib/engine';

// Keep a single Rust instance for the run. No expected answers cross this pipe.
const engine = await loadEngine();
for await (const line of createInterface({ input: process.stdin })) {
  const { pins, needs, runs, walk } = JSON.parse(line);
  console.log(JSON.stringify(engine.verdict(pins, needs, runs, walk)));
}
