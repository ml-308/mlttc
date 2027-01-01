-- Vehicle feedback author-review workflow. Run once on the Pages mlttcd D1 database.
ALTER TABLE VEHICLE_REPORT
  ADD COLUMN WORKFLOW_STATUS TEXT NOT NULL DEFAULT 'pending-review'
  CHECK (WORKFLOW_STATUS IN ('pending-review', 'author-action', 'author-resubmitted', 'completed', 'dismissed'));

CREATE INDEX IF NOT EXISTS vehicle_report_workflow_owner_status
  ON VEHICLE_REPORT (USER_ID, WORKFLOW_STATUS, RESOLVEDTIME DESC, ID DESC);
CREATE INDEX IF NOT EXISTS vehicle_report_workflow_vehicle_status
  ON VEHICLE_REPORT (VEHICLE_ID, WORKFLOW_STATUS, STATUS);
