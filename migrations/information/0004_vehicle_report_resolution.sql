-- Add explicit administrator decision to vehicle feedback.
-- Run against the same D1 database bound as Pages mlttcd.
ALTER TABLE VEHICLE_REPORT ADD COLUMN RESOLUTION TEXT CHECK (RESOLUTION IN ('verified', 'not-actionable'));
