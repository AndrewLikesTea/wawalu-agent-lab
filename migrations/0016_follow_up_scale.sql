-- The optional team size and evaluation timeframe a Shiplog follow-up visitor
-- chooses (#3328). Nullable, and NULL when not chosen. No CHECK, so no rebuild:
-- src/leads.js refuses any value not listed in FOLLOW_UP_SCALE (src/lead-capture.js).
ALTER TABLE lead_submissions ADD COLUMN team_size TEXT;
ALTER TABLE lead_submissions ADD COLUMN evaluation_timeframe TEXT;
