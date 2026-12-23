-- Document Templates: the Design & Engineering HOD makes every document and the
-- Design & Engineering Manager approves it. Approval releases the document, so
-- the separate final-release permission is retired.
DELETE FROM identity.permissions WHERE key = 'iso.documents.release';

UPDATE identity.permissions
SET name = 'Approve and release documents',
    description = 'Approve or reject documents of every department. Approval releases the document.'
WHERE key = 'iso.documents.approve';

INSERT INTO identity.roles (key, name, description, is_system) VALUES
  ('document-maker', 'Document Maker',
   'Makes and revises notices and controlled documents and submits them for approval.', false),
  ('document-approver', 'Document Approver',
   'Approves and releases, or rejects, notices and controlled documents.', false)
ON CONFLICT (key) DO NOTHING;

INSERT INTO identity.role_permissions (role_id, permission_id)
SELECT role.id, permission.id
FROM identity.roles role
JOIN identity.permissions permission
  ON permission.key LIKE 'branding.%.read'
  OR (role.key = 'document-maker'
    AND (permission.key LIKE 'branding.%.write' OR permission.key = 'iso.documents.manage'))
  OR (role.key = 'document-approver' AND permission.key = 'iso.documents.approve')
WHERE role.key IN ('document-maker', 'document-approver')
ON CONFLICT DO NOTHING;

-- Attached to the posts, so the rights follow whoever holds them.
INSERT INTO identity.post_role_assignments (post_id, role_id)
SELECT post.id, role.id
FROM recruitment.posts post
JOIN identity.roles role
  ON (post.post_code, role.key) IN (
    ('DE-HO-1', 'document-maker'), ('DE-MA-2-1', 'document-approver'))
ON CONFLICT DO NOTHING;
