import { diffInYears } from '../utils/dates.js';

/** Whole years of service counted from the date of joining in current pay. */
export const serviceYears = (profile, asOf = new Date()) =>
  profile.date_of_joining ? Math.max(0, diffInYears(profile.date_of_joining, asOf)) : 0;
