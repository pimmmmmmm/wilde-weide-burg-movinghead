import { readFileSync } from 'node:fs';
// the tests do not depend on which show mode and scene are the default in the config
export const venue = () => { const v = JSON.parse(readFileSync(new URL('../config/venue.json', import.meta.url), 'utf8')); v.show = { ...v.show, mode: 'follow', scene: 'playlist' }; return v; };
export function run(engine, people, seconds = 6, dt = 1 / 40) {
  for (let i = 0; i < seconds / dt; i++) engine.step(dt, people);
  return engine.state;
}
