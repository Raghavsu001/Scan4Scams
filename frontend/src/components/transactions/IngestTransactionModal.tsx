import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  PlusCircle,
  ShieldAlert,
  Sparkles,
  Upload,
} from 'lucide-react';
import { transactionsApi } from '@/api/endpoints';
import { useToast } from '@/context/ToastContext';
import type { BatchCreateResponse, Channel, TransactionListItem } from '@/types/api';
import {
  Badge,
  Button,
  Input,
  Modal,
  RiskTierBadge,
  Select,
  Tabs,
} from '@/components/ui';
import { formatINR } from '@/utils/format';

const MERCHANT_CATEGORIES = [
  'groceries',
  'food_delivery',
  'dining',
  'retail',
  'electronics',
  'travel',
  'utilities',
  'healthcare',
  'crypto',
  'forex',
  'wire_transfer',
  'gambling',
  'gift_cards',
];

export function IngestTransactionModal({
  open,
  onClose,
  onInspectTransaction,
}: {
  open: boolean;
  onClose: () => void;
  onInspectTransaction: (txnId: number) => void;
}) {
  const { notifySuccess, notifyError } = useToast();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<'single' | 'csv'>('single');

  // Single transaction state
  const [customerCode, setCustomerCode] = useState('');
  const [amountRupees, setAmountRupees] = useState('2500');
  const [merchantName, setMerchantName] = useState('BigBasket');
  const [merchantCategory, setMerchantCategory] = useState('groceries');
  const [channel, setChannel] = useState<Channel>('UPI');
  const [deviceId, setDeviceId] = useState('DEV-001-A');
  const [ipAddress, setIpAddress] = useState('103.24.10.15');
  const [city, setCity] = useState('Chennai');
  const [country, setCountry] = useState('India');
  const [offHours, setOffHours] = useState(false);
  const [createdTxn, setCreatedTxn] = useState<TransactionListItem | null>(null);

  // CSV upload state
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [batchResult, setBatchResult] = useState<BatchCreateResponse | null>(null);

  const customersQuery = useQuery({
    queryKey: ['customers'],
    queryFn: transactionsApi.listCustomers,
    enabled: open,
  });

  const customers = useMemo(() => customersQuery.data ?? [], [customersQuery.data]);
  const selectedCustomer = customers.find((c) => c.customer_code === customerCode) ?? customers[0];

  useEffect(() => {
    if (open && customers.length > 0 && !customerCode) {
      const first = customers[0];
      setCustomerCode(first.customer_code);
      setDeviceId(first.known_devices[0] || 'DEV-001-A');
      setCity(first.home_city);
      setCountry(first.home_country);
    }
  }, [open, customers, customerCode]);

  useEffect(() => {
    if (!open) {
      setCreatedTxn(null);
      setBatchResult(null);
      setCsvFile(null);
    }
  }, [open]);

  const invalidateAfterIngest = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['transactions'] }),
      queryClient.invalidateQueries({ queryKey: ['metrics'] }),
      queryClient.invalidateQueries({ queryKey: ['cases'] }),
    ]);
  };

  const singleMutation = useMutation({
    mutationFn: transactionsApi.create,
    onSuccess: async (txn) => {
      setCreatedTxn(txn);
      notifySuccess(
        `Scored ${txn.txn_ref} (${txn.risk_tier})`,
        `Risk score ${txn.risk_score}/100${txn.case_ref ? ` · Linked to ${txn.case_ref}` : ''}`,
      );
      await invalidateAfterIngest();
    },
    onError: (err) => notifyError(err, 'Unable to create transaction'),
  });

  const csvMutation = useMutation({
    mutationFn: (file: File) => transactionsApi.uploadCsv(file),
    onSuccess: async (res) => {
      setBatchResult(res);
      notifySuccess(
        `CSV processed: ${res.created_count} created`,
        res.rejected_count > 0 ? `${res.rejected_count} row(s) rejected with validation errors.` : 'All rows ingested and scored.',
      );
      await invalidateAfterIngest();
    },
    onError: (err) => notifyError(err, 'CSV upload failed'),
  });

  function applyPreset(kind: 'normal' | 'suspicious') {
    const cust = selectedCustomer;
    setCreatedTxn(null);
    if (kind === 'normal') {
      const avgRupees = cust ? Math.max(500, Math.round(cust.avg_txn_paise / 100)) : 2500;
      setAmountRupees(String(Math.round(avgRupees * 0.85)));
      setMerchantName('BigBasket Superstore');
      setMerchantCategory('groceries');
      setChannel('UPI');
      setDeviceId(cust?.known_devices[0] || 'DEV-001-A');
      setIpAddress('103.24.18.42');
      setCity(cust?.home_city || 'Chennai');
      setCountry(cust?.home_country || 'India');
      setOffHours(false);
    } else {
      const avgRupees = cust ? Math.round(cust.avg_txn_paise / 100) : 5000;
      setAmountRupees(String(Math.max(75000, avgRupees * 9)));
      setMerchantName('CoinVault Exchange');
      setMerchantCategory('crypto');
      setChannel('NETBANKING');
      setDeviceId('DEV-UNKNOWN-999');
      setIpAddress('185.220.101.44');
      setCity('Dubai');
      setCountry('UAE');
      setOffHours(true);
    }
  }

  function handleSingleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const numericRupees = Number.parseFloat(amountRupees);
    if (!Number.isFinite(numericRupees) || numericRupees <= 0) {
      notifyError(new Error('Enter a valid amount greater than ₹0.'), 'Invalid amount');
      return;
    }
    const amountPaise = Math.round(numericRupees * 100);
    const now = new Date();
    const txnTime = offHours
      ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 2, 15, 0))
          .toISOString()
          .replace(/\.\d{3}Z$/, 'Z')
      : now.toISOString().replace(/\.\d{3}Z$/, 'Z');

    singleMutation.mutate({
      customer_code: customerCode || selectedCustomer?.customer_code,
      amount_paise: amountPaise,
      currency: 'INR',
      merchant_name: merchantName.trim(),
      merchant_category: merchantCategory,
      channel,
      device_id: deviceId.trim(),
      ip_address: ipAddress.trim(),
      city: city.trim(),
      country: country.trim(),
      txn_time: txnTime,
    });
  }

  function handleDownloadTemplate() {
    const c1 = customers[0];
    const c2 = customers[1] ?? c1;
    const code1 = c1?.customer_code || 'CUST-1001';
    const dev1 = c1?.known_devices[0] || 'DEV-001-A';
    const city1 = c1?.home_city || 'Chennai';
    const code2 = c2?.customer_code || 'CUST-1002';
    const csv = [
      'customer_code,amount_paise,merchant_name,merchant_category,channel,device_id,ip_address,city,country,txn_time',
      `${code1},240000,BigBasket,groceries,UPI,${dev1},103.24.10.12,${city1},India,2026-12-18T11:30:00Z`,
      `${code1},7500000,CoinVault Exchange,crypto,NETBANKING,DEV-NEW-777,185.220.10.9,Dubai,UAE,2026-12-18T02:15:00Z`,
      `${code2},180000,Swiggy Instamart,food_delivery,UPI,${c2?.known_devices[0] || 'DEV-002-A'},103.24.10.19,${c2?.home_city || 'Mumbai'},India,2026-12-18T13:10:00Z`,
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sentinelpay-sample-batch.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const parsedRupees = Number.parseFloat(amountRupees);
  const previewPaise = Number.isFinite(parsedRupees) && parsedRupees > 0 ? Math.round(parsedRupees * 100) : 0;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Ingest Transaction or Batch CSV"
      description="Submit a single payment or upload up to 1,000 rows to score live against the active rule engine."
      maxWidth="max-w-2xl"
    >
      <div className="space-y-5">
        <Tabs
          activeKey={tab}
          onChange={(k) => setTab(k as 'single' | 'csv')}
          tabs={[
            { key: 'single', label: 'Single Transaction' },
            { key: 'csv', label: 'Batch CSV Upload' },
          ]}
        />

        {tab === 'single' && (
          <form onSubmit={handleSingleSubmit} className="space-y-4">
            {/* Quick presets */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-slate-50 px-3.5 py-2.5">
              <span className="text-xs font-medium text-ink-muted">Quick demo presets:</span>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="secondary" onClick={() => applyPreset('normal')}>
                  <Sparkles className="h-3.5 w-3.5 text-[#1E9E63]" />
                  Fill Normal Txn
                </Button>
                <Button type="button" size="sm" variant="secondary" onClick={() => applyPreset('suspicious')}>
                  <ShieldAlert className="h-3.5 w-3.5 text-brand" />
                  Fill Suspicious Txn
                </Button>
              </div>
            </div>

            <div className="grid gap-3.5 sm:grid-cols-2">
              <Select
                label="Customer"
                value={customerCode}
                onChange={(e) => {
                  const code = e.target.value;
                  setCustomerCode(code);
                  const found = customers.find((c) => c.customer_code === code);
                  if (found) {
                    setDeviceId(found.known_devices[0] || deviceId);
                    setCity(found.home_city);
                    setCountry(found.home_country);
                  }
                }}
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.customer_code}>
                    {c.name} ({c.customer_code}) · Avg {formatINR(c.avg_txn_paise)}
                  </option>
                ))}
              </Select>

              <Input
                label="Amount (INR ₹)"
                type="number"
                min={1}
                step="0.01"
                value={amountRupees}
                onChange={(e) => setAmountRupees(e.target.value)}
                hint={previewPaise > 0 ? `Stored as ${previewPaise.toLocaleString('en-IN')} paise (${formatINR(previewPaise)})` : undefined}
                required
              />

              <Input
                label="Merchant Name"
                value={merchantName}
                onChange={(e) => setMerchantName(e.target.value)}
                placeholder="e.g. BigBasket or CoinVault Exchange"
                required
              />

              <Select
                label="Merchant Category"
                value={merchantCategory}
                onChange={(e) => setMerchantCategory(e.target.value)}
              >
                {MERCHANT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat.replace('_', ' ')}
                  </option>
                ))}
              </Select>

              <Select
                label="Channel"
                value={channel}
                onChange={(e) => setChannel(e.target.value as Channel)}
              >
                <option value="UPI">UPI</option>
                <option value="CARD">CARD</option>
                <option value="NETBANKING">NETBANKING</option>
                <option value="ATM">ATM</option>
              </Select>

              <Input
                label="Device ID"
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value)}
                hint={selectedCustomer ? `Known: ${selectedCustomer.known_devices.join(', ')}` : undefined}
                required
              />

              <Input
                label="City"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                hint={selectedCustomer ? `Known: ${selectedCustomer.known_cities.join(', ')}` : undefined}
                required
              />

              <Input
                label="Country"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                required
              />

              <Input
                label="IP Address"
                value={ipAddress}
                onChange={(e) => setIpAddress(e.target.value)}
                required
              />

              <div className="flex items-end pb-1.5">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-ink">
                  <input
                    type="checkbox"
                    checked={offHours}
                    onChange={(e) => setOffHours(e.target.checked)}
                    className="h-4 w-4 rounded border-line text-brand"
                  />
                  Simulate off-hours timestamp (02:15 UTC)
                </label>
              </div>
            </div>

            {createdTxn && (
              <div className="rounded-card border border-line bg-slate-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#1E9E63]" />
                    <span className="font-mono text-xs font-semibold text-ink">
                      {createdTxn.txn_ref}
                    </span>
                    <RiskTierBadge tier={createdTxn.risk_tier} />
                    <span className="tabular-money text-xs font-semibold text-ink">
                      Score: {createdTxn.risk_score}/100
                    </span>
                    {createdTxn.case_ref && (
                      <Badge className="border border-line bg-white text-ink">
                        Case {createdTxn.case_ref}
                      </Badge>
                    )}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      const id = createdTxn.id;
                      onClose();
                      onInspectTransaction(id);
                    }}
                  >
                    Inspect in Drawer
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
                {createdTxn.score_breakdown.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {createdTxn.score_breakdown.map((b) => (
                      <Badge
                        key={b.rule_key}
                        className="border border-red-200 bg-red-50 text-[#B42318]"
                      >
                        {b.rule_key} ({b.points > 0 ? `+${b.points}` : b.points})
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-line pt-4">
              <Button type="button" variant="secondary" onClick={onClose}>
                Close
              </Button>
              <Button type="submit" loading={singleMutation.isPending}>
                <PlusCircle className="h-4 w-4" />
                Submit &amp; Score
              </Button>
            </div>
          </form>
        )}

        {tab === 'csv' && (
          <div className="space-y-4">
            <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-5 text-center">
              <FileSpreadsheet className="mx-auto h-8 w-8 text-ink-muted" aria-hidden="true" />
              <p className="mt-2 text-sm font-semibold text-ink">Upload Transaction Batch CSV</p>
              <p className="mt-1 text-xs text-ink-muted">
                Columns: <span className="font-mono">customer_code, amount_paise, merchant_name, merchant_category, channel, device_id, ip_address, city, country</span> (max 1,000 rows). Invalid rows are reported individually without failing valid rows.
              </p>

              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-line bg-white px-3.5 py-2 text-xs font-medium text-ink shadow-sm hover:bg-slate-50">
                  <Upload className="h-3.5 w-3.5 text-brand" />
                  {csvFile ? csvFile.name : 'Choose CSV file'}
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    className="sr-only"
                    onChange={(e) => {
                      setBatchResult(null);
                      setCsvFile(e.target.files?.[0] ?? null);
                    }}
                  />
                </label>

                <Button type="button" size="sm" variant="ghost" onClick={handleDownloadTemplate}>
                  <Download className="h-3.5 w-3.5" />
                  Download Sample CSV
                </Button>
              </div>
            </div>

            {batchResult && (
              <div className="space-y-3 rounded-card border border-line bg-white p-4">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <Badge className="border border-line bg-slate-100 text-ink">
                    Total: {batchResult.total_rows}
                  </Badge>
                  <Badge className="border border-emerald-200 bg-emerald-50 text-emerald-800">
                    Created: {batchResult.created_count}
                  </Badge>
                  <Badge
                    className={
                      batchResult.rejected_count > 0
                        ? 'border border-red-200 bg-red-50 text-[#B42318]'
                        : 'border border-line bg-slate-100 text-ink-muted'
                    }
                  >
                    Rejected: {batchResult.rejected_count}
                  </Badge>
                </div>

                <div className="max-h-48 overflow-y-auto rounded-lg border border-line">
                  <table className="min-w-full divide-y divide-line text-left text-xs">
                    <thead className="bg-slate-50 text-ink-muted">
                      <tr>
                        <th className="px-3 py-2">Row</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {batchResult.results.map((r) => (
                        <tr key={r.row}>
                          <td className="px-3 py-2 font-mono text-ink-muted">#{r.row}</td>
                          <td className="px-3 py-2">
                            {r.status === 'created' ? (
                              <span className="inline-flex items-center gap-1 font-medium text-[#1E9E63]">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Created
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-medium text-[#D92D20]">
                                <AlertTriangle className="h-3.5 w-3.5" />
                                Rejected
                              </span>
                            )}
                          </td>
                          <td className="break-words px-3 py-2 text-ink">
                            {r.status === 'created' ? (
                              <span className="inline-flex flex-wrap items-center gap-2">
                                <span className="font-mono font-semibold">{r.txn_ref}</span>
                                {r.risk_tier && <RiskTierBadge tier={r.risk_tier} />}
                                <span className="tabular-money text-ink-muted">
                                  Score {r.risk_score}
                                </span>
                              </span>
                            ) : (
                              <span className="text-[#B42318]">{r.errors.join('; ')}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-line pt-4">
              <Button type="button" variant="secondary" onClick={onClose}>
                Close
              </Button>
              <Button
                type="button"
                disabled={!csvFile}
                loading={csvMutation.isPending}
                onClick={() => csvFile && csvMutation.mutate(csvFile)}
              >
                <Upload className="h-4 w-4" />
                Upload &amp; Score Batch
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
