// Writes public/campify-demo-enrollments-b.csv: a second, entirely synthetic enrollment history in the
// same placeholder Teamworks format as campify-demo-enrollments.csv, with different values.
// Run: node scripts/generate-sample-enrollments.mjs
//
// IDs use an SMP- prefix, not the reserved DEMO- sample IDs, so the file can be imported alongside
// the first sample without ID conflicts. "Clear sample data" does not remove SMP- rows.
import { writeFileSync } from 'node:fs';
import Papa from 'papaparse';

// Deterministic pseudo-random numbers, so the file is identical on every run.
let seed = 20261130;
const rand = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const pick = list => list[Math.floor(rand() * list.length)];
const weighted = pairs => { let r = rand() * pairs.reduce((s, [, w]) => s + w, 0); for (const [v, w] of pairs) if ((r -= w) < 0) return v; return pairs.at(-1)[0]; };
const iso = d => d.toISOString().slice(0, 10);
const addDays = (date, n) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);

const TODAY = '2026-11-30'; // registrations are generated up to this date
const schools = [
  ['Culbreth Middle School', 'Chapel Hill–Carrboro', 14], ['Rogers-Herr Middle School', 'Durham', 12],
  ['Durham School of the Arts', 'Durham', 11], ['East Chapel Hill High School', 'Chapel Hill–Carrboro', 9],
  ['Martin Middle School', 'Wake', 7], ['Smith Middle School', 'Chapel Hill–Carrboro', 7],
  ['Githens Middle School', 'Durham', 6], ['Riverside High School', 'Durham', 5], ['Cary High School', 'Wake', 4],
  ['Orange High School', 'Orange', 4], ['Lowes Grove Middle School', 'Durham', 4], ['Phillips Middle School', 'Chapel Hill–Carrboro', 3],
  ['Panther Creek High School', 'Wake', 3], ['Gravelly Hill Middle School', 'Orange', 2], ['Unknown', 'Unknown', 3],
];
const referrals = [['Duke outreach', 45], ['Word of mouth', 18], ['Play’n Sports', 12], ['Social media', 10], ['School coach', 8], ['Unknown', 7]];
const firstNames = ['Aiden', 'Bryce', 'Caleb', 'Dante', 'Eli', 'Finn', 'Gabe', 'Hudson', 'Isaac', 'Jalen', 'Kai', 'Landon', 'Mateo', 'Nolan', 'Owen', 'Parker', 'Quinn', 'Rowan', 'Silas', 'Theo', 'Uriel', 'Vince', 'Wes', 'Xavier', 'Yusuf', 'Zane', 'Amari', 'Brooks', 'Cruz', 'Desmond'];
const lastNames = ['Abbott', 'Barnes', 'Castillo', 'Dawson', 'Ellis', 'Fletcher', 'Garrison', 'Holloway', 'Ingram', 'Jennings', 'Keller', 'Lowery', 'Mercer', 'Nash', 'Okafor', 'Pruitt', 'Quintero', 'Ramsey', 'Sutton', 'Tate', 'Underwood', 'Vasquez', 'Whitaker', 'Yates'];
// Camp schedule per camp year: [code, name, type, month-day start, length in days, price, capacity share]
const campPlan = [
  ['WHC', 'Winter Hitting Clinic', 'Clinic', '01-17', 2, 150, 0.12],
  ['SSC', 'Summer Skills Camp', 'Skills', '06-15', 4, 245, 0.30],
  ['YDC', 'Youth Development Camp', 'Youth', '07-13', 4, 195, 0.26],
  ['PCC', 'Pitching & Catching Camp', 'Pitching', '07-27', 3, 275, 0.14],
  ['FPC', 'Fall Prospect Camp', 'Prospect', '11-14', 2, 325, 0.18],
];
const enrollmentsPerYear = { 2023: 132, 2024: 151, 2025: 178, 2026: 204, 2027: 215 };

const players = []; // returning players are drawn from earlier years
let playerCount = 0;
function newPlayer() {
  playerCount++;
  const [school, district] = weighted(schools.map(s => [s, s[2]]));
  return { id: `SMP-P${String(playerCount).padStart(4, '0')}`, name: `${pick(firstNames)} ${pick(lastNames)}`, school, district, referral: weighted(referrals) };
}

const rows = [];
let registration = 0;
for (const [yearText, total] of Object.entries(enrollmentsPerYear)) {
  const year = Number(yearText);
  const opens = `${year - 1}-09-01`; // registration for a camp year opens the previous September
  const pool = players.slice();
  const yearPlayers = new Set();
  for (let i = 0; i < total; i++) {
    const camp = weighted(campPlan.map(c => [c, c[6]]));
    const [code, name, type, monthDay, length, price] = camp;
    const starts = `${year}-${monthDay}`;
    const closes = addDays(starts, -3);
    // Sign-ups accelerate toward camp: a power curve over the registration window.
    const registered = addDays(opens, Math.floor(daysBetween(opens, closes) * Math.pow(rand(), 0.55)));
    if (registered > TODAY) continue; // the current season is only partly registered so far
    // About 40% of sign-ups come from players who attended in an earlier year.
    let player = pool.length && rand() < 0.4 ? pick(pool) : null;
    if (!player) { player = newPlayer(); players.push(player); }
    yearPlayers.add(player.id);
    const status = weighted([['confirmed', 92], ['cancelled', 5], ['waitlisted', 3]]);
    const discount = weighted([[0, 80], [25, 14], [price, 6]]); // sibling discount, or a full scholarship
    registration++;
    rows.push({
      'Registration ID': `SMP-R${String(registration).padStart(5, '0')}`, 'Participant ID': player.id, 'Participant Name': player.name,
      'Camp ID': `SMP-C${year}-${code}`, 'Camp Name': name, 'Camp Type': type, 'Start Date': starts, 'End Date': addDays(starts, length - 1),
      'Registration Date': registered, 'School': player.school, 'District': player.district,
      // Returning players usually heard about camp before; first-timers report their own source.
      'Referral Source': player.referral, 'Status': status,
      'Amount Paid': status === 'cancelled' ? '0.00' : (price - discount).toFixed(2),
    });
  }
}
rows.sort((a, b) => a['Registration Date'].localeCompare(b['Registration Date']) || a['Registration ID'].localeCompare(b['Registration ID']));
writeFileSync('public/campify-demo-enrollments-b.csv', Papa.unparse(rows));
console.log(`Wrote ${rows.length} synthetic enrollments (${playerCount} players) to public/campify-demo-enrollments-b.csv`);
