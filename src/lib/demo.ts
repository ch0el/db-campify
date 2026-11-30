import type { Dataset, Enrollment } from './types';
/** Demo clock: the in-memory demo shows the dashboard as of this date in the 2026 registration season. */
export const DEMO_TODAY = '2026-04-22';
const registrationDate = (year: number, offset: number) => new Date(Date.UTC(year, 0, 4 + offset)).toISOString().slice(0, 10);
// Entirely synthetic. Stable participant IDs intentionally repeat across years.
export function demoDataset(): Dataset {
  const enrollments: Enrollment[] = [];
  const schools = ['Riverside High School', 'Jordan High School', 'Chapel Hill High School', 'Cary High School', 'Northern High School', 'East Chapel Hill High School'];
  const districts = ['Durham', 'Durham', 'Chapel Hill–Carrboro', 'Wake', 'Durham', 'Chapel Hill–Carrboro'];
  const names = ['Alex', 'Cameron', 'Jordan', 'Morgan', 'Riley', 'Sam', 'Taylor', 'Casey'];
  const counts = [84, 109, 96, 132, 156];
  for (let yi = 0; yi < 5; yi++) {
    const year = 2022 + yi;
    for (let i = 0; i < counts[yi]; i++) {
      const camp = i % 3;
      const person = (i + yi * 70) % 400;
      const starts = [`${year}-06-15`, `${year}-07-12`, `${year}-11-21`][camp];
      enrollments.push({
        registration_id: `DEMO-${year}-${i + 1}`, participant_id: `DEMO-P${person}`,
        participant_name: `${names[person % names.length]} Sample ${person + 1}`,
        camp_id: `DEMO-C${year}-${camp}`, camp_name: ['Summer Skills Camp', 'Youth Development Camp', 'Fall Prospect Camp'][camp],
        camp_type: ['Skills', 'Youth', 'Prospect'][camp], starts_on: starts,
        ends_on: [`${year}-06-18`, `${year}-07-15`, `${year}-11-22`][camp],
        // Registrations open Jan 4 and accelerate toward the June camps (37 is coprime with every count).
        registered_on: registrationDate(year, Math.floor(158 * Math.sqrt((i * 37) % counts[yi] / counts[yi]))),
        school: schools[person % schools.length], district: districts[person % schools.length],
        referral_source: i % 10 < 6 ? 'Duke outreach' : ['Word of mouth', 'Play’n Sports', 'Unknown'][i % 3],
        status: i % 23 === 0 ? 'cancelled' : i % 29 === 0 ? 'waitlisted' : 'confirmed',
        amount_cents: [22500, 17500, 30000][camp],
      });
    }
  }
  return { enrollments, imports: [], goals: Array.from({ length: 5 }, (_, i) => ({ year: 2022 + i, target: [90, 110, 120, 140, 160][i], capacity: [130, 160, 170, 200, 230][i] })) };
}

// Reserved IDs used only by the bundled synthetic sample CSV.
export function isSampleEnrollment(row: Enrollment) {
  return /^DEMO-202[2-6]-[0-9]+$/.test(row.registration_id)
    && /^DEMO-P[0-9]+$/.test(row.participant_id)
    && /^DEMO-C202[2-6]-[0-2]$/.test(row.camp_id);
}
