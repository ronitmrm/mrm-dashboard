-- Employment periods from before this system, uploaded by HR as history only.
-- They have no approved post, so the row keeps its own department and designation.
ALTER TABLE recruitment.employee_post_assignments
  ADD COLUMN past_upload boolean NOT NULL DEFAULT false,
  ADD COLUMN past_department text,
  ADD COLUMN past_designation text,
  ADD CONSTRAINT employee_post_assignments_past_upload_ended
    CHECK (NOT past_upload OR ended_on IS NOT NULL);
