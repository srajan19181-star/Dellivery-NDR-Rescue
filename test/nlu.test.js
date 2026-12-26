import test from 'node:test';
import assert from 'node:assert/strict';

process.env.FAKE_TODAY = '2026-12-21'; // a Monday
const { understand, parseSlot, parseAddress, detectLanguage, mightContainAddress } = await import('../src/nlu.js');
const { maskPII } = await import('../src/util.js');

test('"stop" opts out, but "stop wasting my time" is only abuse', () => {
  assert.equal(understand('STOP').intent, 'opt_out');
  assert.equal(understand('please stop messaging me').intent, 'opt_out');
  assert.equal(understand('stop bhejna band karo').intent, 'opt_out');
  assert.equal(understand('You are useless, stop wasting my time').intent, 'abuse');
});

test('day after tomorrow is not read as tomorrow', () => {
  assert.equal(parseSlot('நாளை மறுநாள் காலை').date, '2026-12-23');
  assert.equal(parseSlot('day after tomorrow evening').date, '2026-12-23');
  assert.equal(parseSlot('parso nahi, kal shaam').date, '2026-12-22');
});

test('address parts are separated', () => {
  assert.deepEqual(parseAddress('Address galat hai. Flat 302, Sector 21, SBI ATM ke paas, pincode 226010'), {
    line1: 'Flat 302, Sector 21', landmark: 'SBI ATM', pincode: '226010',
  });
});

test('one-word replies keep the current language', () => {
  assert.equal(detectLanguage('STOP', 'ta'), 'ta');
  assert.equal(detectLanguage('कल शाम'), 'hi');
});

test('personal details are masked', () => {
  const masked = maskPII('Kavya 9167021521 lives at 12 Gandhi Nagar 400013', { name: 'Kavya Sharma', line1: '12 Gandhi Nagar' });
  assert.ok(!/9167021521|400013|Kavya|Gandhi/.test(masked), masked);
});

test('address-like text is never sent to the LLM', () => {
  assert.ok(mightContainAddress('the lane behind Shiv mandir in Gandhi Nagar'));
  assert.ok(!mightContainAddress('I will be free once my exam is over'));
});

test('a short English reply switches the language; a place name does not', () => {
  assert.equal(detectLanguage('tomorrow evening', 'hi'), 'en');
  assert.equal(detectLanguage('Yes, correct', 'ta'), 'en');
  assert.equal(detectLanguage('kal shaam', 'en'), 'hinglish');
  assert.equal(detectLanguage('Hanuman temple', 'hinglish'), 'hinglish');
});

test('a ruled-out day is never booked, and weekday names work in every language', () => {
  const date = (t) => parseSlot(t).date; // FAKE_TODAY is Monday 21 December
  assert.equal(date('not Tuesday, Wednesday evening'), '2026-12-23');
  assert.equal(date('mujhe kal mat bhejo'), null);
  assert.equal(date('ghar pe koi nahi hoga kal'), null);
  assert.equal(date('main ghar pe nahi tha, kal dopahar theek hai'), '2026-12-22');
  for (const t of ['budhvar shaam', 'बुधवार सुबह', 'புதன் காலை']) assert.equal(date(t), '2026-12-23', t);
});

test('short stop requests opt out', () => {
  for (const t of ['please stop', 'stop it', 'बंद करो']) assert.equal(understand(t).intent, 'opt_out', t);
  assert.equal(understand('stop wasting my time, idiot').intent, 'abuse');
});
