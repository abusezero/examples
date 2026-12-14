// Stand-ins for your own code. Replace each one with your app's equivalent.

export type GrantedTrial = {
  claimId: string;
  userId: string;
  email: string;
  // The date the trial was granted, as YYYY-MM-DD, and the time, as HH:MM, in the import's time zone.
  grantedOn: string;
  grantedTime?: string;
};

// Reads up to limit trials your app granted, ordered by claim ID, after the given claim ID.
export async function loadGrantedTrials(after: string | null, limit: number): Promise<GrantedTrial[]> {
  throw new Error(`Read up to ${limit} granted trials after ${after ?? "the first"} from your database.`);
}

// Tells your team, through your own alerting.
export async function reportToTeam(message: string): Promise<void> {
  throw new Error(`Send this to your team: ${message}`);
}
