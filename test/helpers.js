import { readFileSync } from 'node:fs';
export const venue = () => JSON.parse(readFileSync(new URL('../config/venue.json', import.meta.url), 'utf8'));
export function run(engine, people, seconds = 6, dt = 1 / 40) {
  for (let i = 0; i < seconds / dt; i++) engine.step(dt, people);
  return engine.state;
}
