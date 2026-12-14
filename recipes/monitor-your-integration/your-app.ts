// Stand-ins for your own code. Replace each one with your app's equivalent.

// Tells your team, through your own alerting.
export async function alertTeam(message: string): Promise<void> {
  throw new Error(`Send this to your team: ${message}`);
}

// Reads the last saved events feed cursor, or undefined to start from the oldest event kept.
export async function loadSavedCursor(): Promise<string | undefined> {
  throw new Error("Read the saved events feed cursor from your storage.");
}

// Saves the events feed cursor, so the next run carries on from there.
export async function saveCursor(cursor: string): Promise<void> {
  throw new Error(`Save the events feed cursor ${cursor} to your storage.`);
}
