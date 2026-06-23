import React, { useMemo, useState } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import Button from '@mui/material/Button';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TableContainer from '@mui/material/TableContainer';
import Paper from '@mui/material/Paper';
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import ArrowRightAltIcon from '@mui/icons-material/ArrowRightAlt';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import useMediaQuery from '@mui/material/useMediaQuery';
import { useTheme } from '@mui/material/styles';
import { CSV_FIELD_OPTIONS } from '../utils/csvImport';
import { validatePasswordEntryFields } from './passwordentryfields';
import { useNetworkStatus } from '../hooks/useNetworkStatus';

const CsvImportDialog = ({
  open,
  title,
  headers,
  rows,
  mapping,
  existingTitles = [],
  onMappingChange,
  importing,
  onClose,
  onConfirm
}) => {
  const rowHeight = 46;
  const requiredFields = useMemo(() => ['title', 'username', 'password'], []);
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const targetFields = useMemo(
    () => CSV_FIELD_OPTIONS.filter((option) => option.value),
    []
  );
  const [draggingColumnIndex, setDraggingColumnIndex] = useState(null);
  const [activeDropField, setActiveDropField] = useState('');
  const [mobilePickerOpen, setMobilePickerOpen] = useState(false);
  const [mobileSelectedColumnIndex, setMobileSelectedColumnIndex] = useState(null);
  const [validationError, setValidationError] = useState('');
  const [verificationRun, setVerificationRun] = useState(false);
  const [verificationResults, setVerificationResults] = useState([]);
  const isOnline = useNetworkStatus();

  const previewRows = useMemo(() => rows.slice(0, 5), [rows]);

  const mappedByField = useMemo(() => {
    const result = {};
    Object.entries(mapping || {}).forEach(([columnIndex, fieldValue]) => {
      if (fieldValue) {
        result[fieldValue] = Number(columnIndex);
      }
    });
    return result;
  }, [mapping]);

  const mappedCount = useMemo(() => {
    return Object.values(mapping || {}).filter(Boolean).length;
  }, [mapping]);

  const mappedPreviewRows = useMemo(() => {
    return previewRows.map((row) => {
      const entry = {};
      targetFields.forEach((field) => {
        const sourceColumnIndex = mappedByField[field.value];
        entry[field.value] = Number.isInteger(sourceColumnIndex) ? (row[sourceColumnIndex] || '') : '';
      });
      return entry;
    });
  }, [previewRows, targetFields, mappedByField]);

  const verificationSummary = useMemo(() => {
    const total = verificationResults.length;
    const passed = verificationResults.filter((row) => row.isValid).length;
    const failed = total - passed;
    return { total, passed, failed };
  }, [verificationResults]);

  const existingTitleSet = useMemo(() => {
    return new Set(
      (existingTitles || [])
        .map((titleValue) => String(titleValue || '').trim().toLowerCase())
        .filter(Boolean)
    );
  }, [existingTitles]);

  const assignColumnToField = (columnIndex, fieldValue) => {
    if (!fieldValue) return;

    const currentMappedColumn = mappedByField[fieldValue];
    if (Number.isInteger(currentMappedColumn) && currentMappedColumn !== columnIndex) {
      onMappingChange(currentMappedColumn, '');
    }

    onMappingChange(columnIndex, fieldValue);
    setValidationError('');
    setVerificationRun(false);
  };

  const clearFieldMapping = (fieldValue) => {
    const colIdx = mappedByField[fieldValue];
    if (Number.isInteger(colIdx)) {
      onMappingChange(colIdx, '');
      setValidationError('');
      setVerificationRun(false);
    }
  };

  const onDragStartColumn = (event, columnIndex) => {
    event.dataTransfer.setData('text/plain', String(columnIndex));
    setDraggingColumnIndex(columnIndex);
  };

  const onDragEndColumn = () => {
    setDraggingColumnIndex(null);
    setActiveDropField('');
  };

  const onDropToField = (event, fieldValue) => {
    event.preventDefault();
    setActiveDropField('');
    const raw = event.dataTransfer.getData('text/plain');
    const columnIndex = Number(raw);
    if (!Number.isInteger(columnIndex) || columnIndex < 0 || columnIndex >= headers.length) return;
    assignColumnToField(columnIndex, fieldValue);
  };

  const openMobilePicker = (columnIndex) => {
    setMobileSelectedColumnIndex(columnIndex);
    setMobilePickerOpen(true);
  };

  const closeMobilePicker = () => {
    setMobilePickerOpen(false);
    setMobileSelectedColumnIndex(null);
  };

  const assignSelectedMobileColumn = (fieldValue) => {
    if (!Number.isInteger(mobileSelectedColumnIndex)) return;
    assignColumnToField(mobileSelectedColumnIndex, fieldValue);
    closeMobilePicker();
  };

  const resetAllMappings = () => {
    headers.forEach((_, idx) => {
      if (mapping?.[idx]) {
        onMappingChange(idx, '');
      }
    });
    setValidationError('');
    setVerificationRun(false);
  };

  const displayFieldLabel = (field) => {
    const baseLabel = field.value === 'title' ? 'Name' : field.label;
    return requiredFields.includes(field.value)
      ? `${baseLabel} *`
      : baseLabel;
  };

  const validateMandatoryFields = () => {
    const missingMapping = requiredFields.find((fieldKey) => !Number.isInteger(mappedByField[fieldKey]));
    if (missingMapping) {
      const label = missingMapping === 'title' ? 'Name' : targetFields.find((field) => field.value === missingMapping)?.label || missingMapping;
      return `${label} is mandatory. Map it before importing.`;
    }

    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      const row = rows[rowIndex] || [];
      for (const fieldKey of requiredFields) {
        const colIdx = mappedByField[fieldKey];
        const value = Number.isInteger(colIdx) ? String(row[colIdx] || '').trim() : '';
        if (!value) {
          const label = fieldKey === 'title' ? 'Name' : targetFields.find((field) => field.value === fieldKey)?.label || fieldKey;
          return `Row ${rowIndex + 1}: ${label} is required.`;
        }
      }
    }

    return '';
  };

  const runVerification = () => {
    const validationMessage = validateMandatoryFields();
    if (validationMessage) {
      setValidationError(validationMessage);
      setVerificationResults([]);
      setVerificationRun(true);
      return;
    }

    const importSeenTitles = new Set();

    const results = rows.map((row, idx) => {
      const issues = [];
      const titleIdx = mappedByField.title;
      const usernameIdx = mappedByField.username;
      const passwordIdx = mappedByField.password;
      const urlIdx = mappedByField.url;
      const remarksIdx = mappedByField.remarks;
      const expiresIdx = mappedByField.expires;

      const title = Number.isInteger(titleIdx) ? String(row[titleIdx] || '').trim() : '';
      const username = Number.isInteger(usernameIdx) ? String(row[usernameIdx] || '').trim() : '';
      const password = Number.isInteger(passwordIdx) ? String(row[passwordIdx] || '').trim() : '';
      const url = Number.isInteger(urlIdx) ? String(row[urlIdx] || '').trim() : '';
      const remarks = Number.isInteger(remarksIdx) ? String(row[remarksIdx] || '') : '';
      const expires = Number.isInteger(expiresIdx) ? String(row[expiresIdx] || '').trim() : '';

      const entryErrors = validatePasswordEntryFields({
        title,
        username,
        password,
        url,
        remarks,
        expires
      });

      if (entryErrors.title) issues.push(entryErrors.title);
      if (entryErrors.username) issues.push(entryErrors.username);
      if (entryErrors.password) issues.push(entryErrors.password);
      if (entryErrors.url) issues.push(entryErrors.url);
      if (entryErrors.expires) issues.push(entryErrors.expires);
      if (entryErrors.remarks) issues.push(entryErrors.remarks);

      if (title && !entryErrors.title) {
        const normalizedTitle = title.toLowerCase();
        if (existingTitleSet.has(normalizedTitle)) {
          issues.push('Name already exists in vault');
        }
        if (importSeenTitles.has(normalizedTitle)) {
          issues.push('Duplicate Name in CSV');
        } else {
          importSeenTitles.add(normalizedTitle);
        }
      }

      return {
        rowNumber: idx + 1,
        identifier: title || username || `Row ${idx + 1}`,
        isValid: issues.length === 0,
        message: issues.length ? issues.join(' | ') : 'Passed'
      };
    });

    setValidationError('');
    setVerificationResults(results);
    setVerificationRun(true);
  };

  const handleConfirmImport = async () => {
    if (importing) return;

    if (!verificationRun) {
      setValidationError('Verify CSV rows first.');
      return;
    }

    if (verificationSummary.passed === 0) {
      setValidationError('No valid rows to import. Fix failed rows or mapping, then verify again.');
      return;
    }

    const validationMessage = validateMandatoryFields();
    if (validationMessage) {
      setValidationError(validationMessage);
      return;
    }

    const validRowIndexes = verificationResults
      .filter((item) => item.isValid)
      .map((item) => item.rowNumber - 1);

    setValidationError('');
    await onConfirm(validRowIndexes);
  };

  return (
    <Dialog open={open} onClose={importing ? undefined : onClose} fullWidth maxWidth="lg" fullScreen={isMobile}>
      <DialogTitle sx={{ bgcolor: 'primary.main', color: 'common.white' }}>
        {title || 'Import CSV'}
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1, mb: 2 }}>
          Drag a CSV column name to a target field, then import.
        </Typography>
        <Typography variant="caption" color="error.main" sx={{ display: 'block', mb: 1 }}>
          * Name, Username and Password are mandatory.
        </Typography>
        {validationError ? (
          <Typography variant="body2" color="error.main" sx={{ mb: 1.5 }}>
            {validationError}
          </Typography>
        ) : null}

        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr auto 1fr' }, gap: 2, mb: 2 }}>
          <Paper variant="outlined" sx={{ p: 1.5 }}>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>
              CSV Columns ({headers.length})
            </Typography>
            <Stack spacing={1}>
              {headers.map((header, idx) => {
                const mappedField = mapping?.[idx];
                const mappedLabel = targetFields.find((f) => f.value === mappedField)?.label;
                return (
                  <Box key={`src-wrap-${idx}`} sx={{ minHeight: rowHeight, display: 'flex', alignItems: 'center' }}>
                    <Chip
                      key={`src-${idx}`}
                      icon={<DragIndicatorIcon fontSize="small" />}
                      label={mappedField ? (
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                          <span>{header}</span>
                          <ArrowRightAltIcon fontSize="small" />
                          <span>{mappedLabel}</span>
                        </Box>
                      ) : header}
                      color={mappedField ? 'primary' : 'default'}
                      variant={mappedField ? 'filled' : 'outlined'}
                      draggable={!isMobile}
                      onDragStart={(event) => onDragStartColumn(event, idx)}
                      onDragEnd={onDragEndColumn}
                      onClick={() => {
                        if (isMobile) openMobilePicker(idx);
                      }}
                      sx={{
                        justifyContent: 'flex-start',
                        cursor: isMobile ? 'pointer' : 'grab',
                        opacity: draggingColumnIndex === idx ? 0.7 : 1,
                        borderRadius: 1.5,
                        minHeight: rowHeight,
                        width: '100%'
                      }}
                    />
                  </Box>
                );
              })}
            </Stack>
          </Paper>

          <Box
            sx={{
              display: { xs: 'none', md: 'flex' },
              alignItems: 'center',
              justifyContent: 'center',
              px: 0.5
            }}
          >
            <ArrowForwardIcon color="primary" sx={{ fontSize: 30 }} />
          </Box>

          <Paper variant="outlined" sx={{ p: 1.5 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
              <Typography variant="subtitle2">Target Fields ({mappedCount} mapped)</Typography>
              <Button size="small" onClick={resetAllMappings} disabled={!mappedCount}>Reset All</Button>
            </Box>
            <Stack spacing={1}>
              {targetFields.map((field) => {
                const columnIndex = mappedByField[field.value];
                const mappedHeader = Number.isInteger(columnIndex) ? headers[columnIndex] : 'Drop column here';
                const isActiveDrop = activeDropField === field.value;
                return (
                  <Box
                    key={`target-${field.value}`}
                    onDragOver={(event) => {
                      event.preventDefault();
                      setActiveDropField(field.value);
                    }}
                    onDragLeave={() => setActiveDropField('')}
                    onDrop={(event) => onDropToField(event, field.value)}
                    sx={{
                      border: '1px dashed',
                      borderColor: isActiveDrop ? 'primary.main' : (Number.isInteger(columnIndex) ? 'primary.main' : 'divider'),
                      bgcolor: isActiveDrop ? 'action.hover' : 'transparent',
                      borderRadius: 1,
                      px: 1,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 1,
                      transition: 'all 0.15s ease',
                      minHeight: rowHeight
                    }}
                  >
                    <Typography variant="body2" sx={{ fontWeight: 600, minWidth: 110 }}>{displayFieldLabel(field)}</Typography>
                    <Typography variant="body2" color={Number.isInteger(columnIndex) ? 'text.primary' : 'text.secondary'} sx={{ flexGrow: 1 }}>
                      {mappedHeader}
                    </Typography>
                    <Button
                      size="small"
                      onClick={() => clearFieldMapping(field.value)}
                      disabled={!Number.isInteger(columnIndex)}
                    >
                      Clear
                    </Button>
                  </Box>
                );
              })}
            </Stack>
          </Paper>
        </Box>

        <Typography variant="subtitle2" sx={{ mb: 1 }}>Preview (first 5 rows)</Typography>
        <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 280 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                {targetFields.map((field) => (
                  <TableCell key={`h-${field.value}`}>{displayFieldLabel(field)}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {mappedPreviewRows.length ? mappedPreviewRows.map((row, rowIndex) => (
                <TableRow key={`r-${rowIndex}`}>
                  {targetFields.map((field) => (
                    <TableCell key={`c-${rowIndex}-${field.value}`}>{row[field.value] || '-'}</TableCell>
                  ))}
                </TableRow>
              )) : (
                <TableRow>
                  <TableCell colSpan={Math.max(1, targetFields.length)}>No rows to preview</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>

        <Box sx={{ mt: 2 }}>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            Verification Results
          </Typography>
          {verificationRun ? (
            <>
              <Typography variant="body2" sx={{ mb: 1 }}>
                Passed: {verificationSummary.passed} / {verificationSummary.total}
              </Typography>
              {verificationSummary.failed > 0 ? (
                <Typography variant="body2" color="warning.main" sx={{ mb: 1 }}>
                  Failed rows will be skipped. Only passed rows will be imported.
                </Typography>
              ) : null}
              {isMobile ? (
                <Stack spacing={1} sx={{ maxHeight: 280, overflowY: 'auto' }}>
                  {verificationResults.map((item) => (
                    <Paper key={`verify-mobile-${item.rowNumber}`} variant="outlined" sx={{ p: 1.25 }}>
                      <Typography variant="caption" color="text.secondary">
                        Row {item.rowNumber}
                      </Typography>
                      <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
                        {item.identifier}
                      </Typography>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                        {item.isValid ? <CheckCircleOutlineIcon color="success" fontSize="small" /> : <ErrorOutlineIcon color="error" fontSize="small" />}
                        <Typography variant="body2" color={item.isValid ? 'success.main' : 'error.main'}>
                          {item.message}
                        </Typography>
                      </Box>
                    </Paper>
                  ))}
                </Stack>
              ) : (
                <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 220 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        <TableCell>Row</TableCell>
                        <TableCell>Password</TableCell>
                        <TableCell>Status</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {verificationResults.map((item) => (
                        <TableRow key={`verify-${item.rowNumber}`}>
                          <TableCell>{item.rowNumber}</TableCell>
                          <TableCell>{item.identifier}</TableCell>
                          <TableCell>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                              {item.isValid ? <CheckCircleOutlineIcon color="success" fontSize="small" /> : <ErrorOutlineIcon color="error" fontSize="small" />}
                              <Typography variant="body2" color={item.isValid ? 'success.main' : 'error.main'}>
                                {item.message}
                              </Typography>
                            </Box>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </>
          ) : (
            <Typography variant="body2" color="text.secondary">
              Click Verify to check which passwords pass validation.
            </Typography>
          )}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={importing}>Cancel</Button>
        <Button onClick={runVerification} variant="outlined" disabled={importing || !rows.length}>Verify</Button>
        {verificationRun && verificationSummary.passed > 0 ? (
          <Button onClick={handleConfirmImport} variant="contained" disabled={importing || !rows.length || !isOnline}>
            Import Passed ({verificationSummary.passed})
          </Button>
        ) : null}
      </DialogActions>

      <Dialog open={mobilePickerOpen} onClose={closeMobilePicker} fullWidth maxWidth="xs">
        <DialogTitle>Map Column</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Column: {Number.isInteger(mobileSelectedColumnIndex) ? headers[mobileSelectedColumnIndex] : ''}
          </Typography>
          <Stack spacing={1}>
            {targetFields.map((field) => (
              <Button key={`mobile-map-${field.value}`} variant="outlined" onClick={() => assignSelectedMobileColumn(field.value)}>
                {displayFieldLabel(field)}
              </Button>
            ))}
            <Button
              variant="text"
              color="error"
              onClick={() => {
                if (Number.isInteger(mobileSelectedColumnIndex)) {
                  onMappingChange(mobileSelectedColumnIndex, '');
                }
                closeMobilePicker();
              }}
            >
              Ignore Column
            </Button>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeMobilePicker}>Close</Button>
        </DialogActions>
      </Dialog>
    </Dialog>
  );
};

export default CsvImportDialog;
