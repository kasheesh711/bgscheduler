ALTER TABLE hiring_requests ADD COLUMN processing_history jsonb NOT NULL DEFAULT '[]'
  CHECK (jsonb_typeof(processing_history) = 'array');
