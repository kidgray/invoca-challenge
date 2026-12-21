import type { Db } from './db.js';
import type { Campaign, Location } from '../ingestion/row-schema.js';

interface CampaignRecord { campaign_id: string; name: string; channel: Campaign['channel']; daily_budget_usd: number }
interface LocationRecord { location_id: string; name: string; timezone: string }

const toCampaign = (r: CampaignRecord): Campaign =>
  ({ campaignId: r.campaign_id, name: r.name, channel: r.channel, dailyBudgetUsd: r.daily_budget_usd });
const toLocation = (r: LocationRecord): Location =>
  ({ locationId: r.location_id, name: r.name, timezone: r.timezone });

export class ReferenceRepo {
  private readonly insertCampaign;
  private readonly insertLocation;
  private readonly allCampaigns;
  private readonly allLocations;
  private readonly campaignByIdStmt;
  private readonly locationByIdStmt;

  constructor(private readonly db: Db) {
    this.insertCampaign = db.prepare(
      'INSERT INTO campaigns (campaign_id, name, channel, daily_budget_usd) VALUES (?, ?, ?, ?)');
    this.insertLocation = db.prepare('INSERT INTO locations (location_id, name, timezone) VALUES (?, ?, ?)');
    this.allCampaigns = db.prepare('SELECT * FROM campaigns ORDER BY campaign_id');
    this.allLocations = db.prepare('SELECT * FROM locations ORDER BY location_id');
    this.campaignByIdStmt = db.prepare('SELECT * FROM campaigns WHERE campaign_id = ?');
    this.locationByIdStmt = db.prepare('SELECT * FROM locations WHERE location_id = ?');
  }

  insertAll(campaigns: Campaign[], locations: Location[]): void {
    this.db.transaction(() => {
      for (const c of campaigns) this.insertCampaign.run(c.campaignId, c.name, c.channel, c.dailyBudgetUsd);
      for (const l of locations) this.insertLocation.run(l.locationId, l.name, l.timezone);
    })();
  }

  campaigns(): Campaign[] { return (this.allCampaigns.all() as CampaignRecord[]).map(toCampaign); }
  locations(): Location[] { return (this.allLocations.all() as LocationRecord[]).map(toLocation); }

  campaignById(id: string): Campaign | undefined {
    const r = this.campaignByIdStmt.get(id) as CampaignRecord | undefined;
    return r && toCampaign(r);
  }

  locationById(id: string): Location | undefined {
    const r = this.locationByIdStmt.get(id) as LocationRecord | undefined;
    return r && toLocation(r);
  }
}
