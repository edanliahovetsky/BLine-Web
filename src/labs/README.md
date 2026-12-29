# Labs

Experimental features a person can turn on in Settings. To add one, add an
entry to `features.ts`. The switch, saved choice and feedback link come with it.
Check it with `useLabsFeature(id)` in React or `isLabsFeatureOn(id)` elsewhere,
both from `src/state/labsStore.ts`.

- A Labs feature never changes the path file format or how the robot drives.
- When it is off, the app looks and works the same as before.
- It is off during lessons, so it never covers what a lesson points at. Both
  checks already do this, and the saved choice returns when the lesson ends.
- It either becomes a normal feature or gets removed. Do not reuse the id of a
  removed feature, because saved choices keep it.

Choices live in User Data, never in a Project. With no entries, Settings does
not show Labs. `npm run dev:labs` opens the editor with a fake feature.
