UPDATE ml_runtime_config
SET ml_role = 'logging_only',
    updated_at = datetime('now')
WHERE ml_role IN ('gate', 'sizer');
