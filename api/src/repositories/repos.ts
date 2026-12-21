import type { Db } from './db.js';
import { CallsRepo } from './calls-repo.js';
import { EventsRepo } from './events-repo.js';
import { ReferenceRepo } from './reference-repo.js';

export interface Repos { calls: CallsRepo; events: EventsRepo; reference: ReferenceRepo }

export function createRepos(db: Db): Repos {
  return { calls: new CallsRepo(db), events: new EventsRepo(db), reference: new ReferenceRepo(db) };
}
