// Versions of the public policies and in-app notices. Bump a version when the text changes in a way people must see again:
// the app then asks each person to acknowledge the new notice, and new sign-ups record the version they accepted.
export const LEGAL_VERSIONS = {
  terms: '2026-12-10',
  privacy: '2026-12-10',
  dpa: '2026-12-10',
};

// In-app notices a person acknowledges. 'location' is shown before GPS attendance and geofenced calls are used.
export const NOTICES = {
  location: '2026-12-10.2', // .2: tracking is part of employment with notice; people acknowledge, they do not consent
};
