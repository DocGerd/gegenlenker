# Review rules

## What not to raise

- In the app itself, leave out problems that need an unusual combination of circumstances to happen, unless they lose the user's data, stop a drive from starting or are a security risk. State how a user gets there in ordinary use; if you can't, don't raise it. This doesn't apply to CI, deployment, release or build tooling.
- Slow or lost connections, first visits and pressing Back at any moment are ordinary use, not unusual circumstances.
- Leave out problems that only affect phones. Supported devices and window sizes are in `docs/usage.md`.
