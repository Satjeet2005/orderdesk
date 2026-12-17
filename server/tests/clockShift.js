// Used only by `npm run test:clock` (vitest.clock.config.js): moves the system clock to FAKE_NOW while
// leaving it ticking, so a test that quietly reads the real clock (instead of an injected one) fails
// at a time of day it was not written for. Only `Date` is shifted; timers are untouched.
const Real = Date;
const target = Real.parse(process.env.FAKE_NOW ?? '');
if (Number.isNaN(target))
  throw new Error('FAKE_NOW must be an ISO time, e.g. 2026-12-17T18:20:00Z');
const delta = target - Real.now();

class ShiftedDate extends Real {
  constructor(...args) {
    if (args.length === 0) super(Real.now() + delta);
    else super(...args);
  }
  static now() {
    return Real.now() + delta;
  }
}
// Mongoose recognises the Date type by the constructor's name.
Object.defineProperty(ShiftedDate, 'name', { value: 'Date' });
globalThis.Date = ShiftedDate;
