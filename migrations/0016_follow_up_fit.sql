-- The optional team size and evaluation timeframe a Shiplog follow-up visitor
-- picks (#3328). Nullable, and NULL when not chosen. No CHECK, so no rebuild:
-- src/leads.js refuses any value not in FOLLOW_UP_FIT (src/lead-capture.js).
ALTER TABLE lead_submissions ADD COLUMN team_size TEXT;
ALTER TABLE lead_submissions ADD COLUMN evaluation_timeframe TEXT;
