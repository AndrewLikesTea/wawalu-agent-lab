-- The optional team size and evaluation timeframe a Shiplog follow-up visitor
-- chooses (#3328). Nullable, and NULL when not chosen: neither is ever required.
-- No CHECK, so no rebuild; src/leads.js refuses any key outside
-- FOLLOW_UP_PROFILE in src/follow-up-profile.js before it reaches the row.
ALTER TABLE lead_submissions ADD COLUMN team_size TEXT;
ALTER TABLE lead_submissions ADD COLUMN evaluation_timeframe TEXT;
