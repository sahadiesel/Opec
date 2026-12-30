'use client';

import { useEffect, useMemo, useState } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useFirestore, useDoc, useMemoFirebase, useUser } from '@/firebase';
import { doc, setDoc } from 'firebase/firestore';
import { User, DrugTestPanelConfig, DrugTestPanelSubstance, SafetyProhibitedItem } from '@/lib/types';
import { canEditSafetyPanelSubstances, canUseSafetyWork } from '@/lib/safety/access';
import { useToast } from '@/hooks/use-toast';
import { Loader2, Plus, Trash2, FlaskConical, Save, Pencil, X } from 'lucide-react';
import { SafetyBackButton } from '@/components/safety/safety-back-button';
import {
  DRUG_TEST_PANEL_DOC_PATH,
  DRUG_TEST_VALIDITY_DAYS,
  DRUG_TEST_VALIDITY_DAYS_MAX,
  resolveDrugTestValidityDays,
} from '@/lib/drug-test-panel';
import { resolveVitalThresholds } from '@/lib/safety/vital-thresholds';

const PANEL_DOC_ID = DRUG_TEST_PANEL_DOC_PATH[1];

export default function DrugTestPanelSettingsPage() {
  const firestore = useFirestore();
  const { toast } = useToast();
  const { isUserLoading } = useUser();
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [rows, setRows] = useState<DrugTestPanelSubstance[]>([]);
  const [prohibitedRows, setProhibitedRows] = useState<SafetyProhibitedItem[]>([]);
  const [validityDaysInput, setValidityDaysInput] = useState(String(DRUG_TEST_VALIDITY_DAYS));
  const [minTempInput, setMinTempInput] = useState('35.5');
  const [maxTempInput, setMaxTempInput] = useState('37.5');
  const [minSysInput, setMinSysInput] = useState('90');
  const [maxSysInput, setMaxSysInput] = useState('140');
  const [minDiaInput, setMinDiaInput] = useState('60');
  const [maxDiaInput, setMaxDiaInput] = useState('90');
  const [minAlcoholInput, setMinAlcoholInput] = useState('0');
  const [maxAlcoholInput, setMaxAlcoholInput] = useState('0');
  const [isSaving, setIsSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);

  useEffect(() => {
    const s = localStorage.getItem('opsflow_user');
    if (s) {
      try {
        setCurrentUser(JSON.parse(s));
      } catch {
        /* ignore */
      }
    }
  }, []);

  const panelRef = useMemoFirebase(
    () => (firestore ? doc(firestore, DRUG_TEST_PANEL_DOC_PATH[0], PANEL_DOC_ID) : null),
    [firestore]
  );
  const { data: panelDoc, isLoading } = useDoc<DrugTestPanelConfig>(panelRef as any);

  const applyPanelDoc = (docData: DrugTestPanelConfig | null | undefined) => {
    if (docData?.substances && Array.isArray(docData.substances)) {
      setRows(docData.substances);
    } else {
      setRows([]);
    }
    setValidityDaysInput(String(resolveDrugTestValidityDays(docData?.validityDays)));
    const limits = resolveVitalThresholds(docData);
    setMinTempInput(String(limits.minBodyTemperatureC));
    setMaxTempInput(String(limits.maxBodyTemperatureC));
    setMinSysInput(String(limits.minBloodPressureSystolic));
    setMaxSysInput(String(limits.maxBloodPressureSystolic));
    setMinDiaInput(String(limits.minBloodPressureDiastolic));
    setMaxDiaInput(String(limits.maxBloodPressureDiastolic));
    setMinAlcoholInput(String(limits.minAlcoholMgPercent));
    setMaxAlcoholInput(String(limits.maxAlcoholMgPercent));
    setProhibitedRows(Array.isArray(docData?.prohibitedItems) ? docData.prohibitedItems : []);
  };

  useEffect(() => {
    if (isEditing) return;
    applyPanelDoc(panelDoc);
  }, [panelDoc, isEditing]);

  const canOpen = useMemo(() => canUseSafetyWork(currentUser), [currentUser]);
  const canEditSubstances = useMemo(() => canEditSafetyPanelSubstances(currentUser), [currentUser]);
  const fieldsLocked = !canEditSubstances || !isEditing;

  const addRow = () => {
    const id =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `sub_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    setRows((r) => [...r, { id, label: '' }]);
  };

  const removeRow = (id: string) => setRows((r) => r.filter((x) => x.id !== id));

  const handleSave = async () => {
    if (!firestore || !currentUser || !canEditSubstances || !isEditing) return;
    const cleaned = rows
      .map((x) => ({ id: x.id, label: x.label.trim() }))
      .filter((x) => x.label.length > 0);
    const prohibitedItems = prohibitedRows
      .map((x) => ({
        id: x.id,
        label: x.label.trim(),
        details: (x.details || '').trim(),
        kind: x.kind === 'medicine' ? 'medicine' as const : 'check' as const,
      }))
      .filter((x) => x.label.length > 0);
    const limits = resolveVitalThresholds({
      minBodyTemperatureC: Number(minTempInput),
      maxBodyTemperatureC: Number(maxTempInput),
      minBloodPressureSystolic: Number(minSysInput),
      maxBloodPressureSystolic: Number(maxSysInput),
      minBloodPressureDiastolic: Number(minDiaInput),
      maxBloodPressureDiastolic: Number(maxDiaInput),
      minAlcoholMgPercent: Number(minAlcoholInput),
      maxAlcoholMgPercent: Number(maxAlcoholInput),
    });
    if (
      canEditSubstances &&
      (limits.minBodyTemperatureC !== Number(minTempInput) ||
        limits.maxBodyTemperatureC !== Number(maxTempInput) ||
        limits.minBloodPressureSystolic !== Number(minSysInput) ||
        limits.maxBloodPressureSystolic !== Number(maxSysInput) ||
        limits.minBloodPressureDiastolic !== Number(minDiaInput) ||
        limits.maxBloodPressureDiastolic !== Number(maxDiaInput) ||
        limits.minAlcoholMgPercent !== Number(minAlcoholInput) ||
        limits.maxAlcoholMgPercent !== Number(maxAlcoholInput))
    ) {
      toast({
        variant: 'destructive',
        title: 'เกณฑ์ไม่ถูกต้อง',
        description: 'ค่าต่ำสุดต้องน้อยกว่าค่าสูงสุด และแอลกอฮอล์ต่ำสุดต้องไม่เกินค่าสูงสุด',
      });
      return;
    }
    const validityDays = Number(validityDaysInput.trim());
    if (canEditSubstances && (!Number.isInteger(validityDays) || validityDays < 1 || validityDays > DRUG_TEST_VALIDITY_DAYS_MAX)) {
      toast({
        variant: 'destructive',
        title: 'จำนวนวันไม่ถูกต้อง',
        description: `ใส่จำนวนเต็ม 1–${DRUG_TEST_VALIDITY_DAYS_MAX} วัน`,
      });
      return;
    }
    setIsSaving(true);
    try {
      await setDoc(
        doc(firestore, DRUG_TEST_PANEL_DOC_PATH[0], PANEL_DOC_ID),
        {
          substances: canEditSubstances ? cleaned : (panelDoc?.substances ?? cleaned),
          prohibitedItems,
          validityDays: canEditSubstances ? validityDays : resolveDrugTestValidityDays(panelDoc?.validityDays),
          minBodyTemperatureC: canEditSubstances ? limits.minBodyTemperatureC : resolveVitalThresholds(panelDoc).minBodyTemperatureC,
          maxBodyTemperatureC: canEditSubstances ? limits.maxBodyTemperatureC : resolveVitalThresholds(panelDoc).maxBodyTemperatureC,
          minBloodPressureSystolic: canEditSubstances ? limits.minBloodPressureSystolic : resolveVitalThresholds(panelDoc).minBloodPressureSystolic,
          maxBloodPressureSystolic: canEditSubstances ? limits.maxBloodPressureSystolic : resolveVitalThresholds(panelDoc).maxBloodPressureSystolic,
          minBloodPressureDiastolic: canEditSubstances ? limits.minBloodPressureDiastolic : resolveVitalThresholds(panelDoc).minBloodPressureDiastolic,
          maxBloodPressureDiastolic: canEditSubstances ? limits.maxBloodPressureDiastolic : resolveVitalThresholds(panelDoc).maxBloodPressureDiastolic,
          minAlcoholMgPercent: canEditSubstances ? limits.minAlcoholMgPercent : resolveVitalThresholds(panelDoc).minAlcoholMgPercent,
          maxAlcoholMgPercent: canEditSubstances ? limits.maxAlcoholMgPercent : resolveVitalThresholds(panelDoc).maxAlcoholMgPercent,
          updatedAt: Date.now(),
          updatedBy: currentUser.displayName || currentUser.email,
        } as DrugTestPanelConfig,
        { merge: true }
      );
      toast({ title: 'บันทึกแล้ว', description: 'แผงงานเซฟตี้ถูกอัปเดต' });
      setIsEditing(false);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'บันทึกไม่สำเร็จ';
      toast({ variant: 'destructive', title: 'Error', description: msg });
    } finally {
      setIsSaving(false);
    }
  };

  const handleCancelEdit = () => {
    applyPanelDoc(panelDoc);
    setIsEditing(false);
  };

  if (isUserLoading || !currentUser) return null;

  if (!canOpen) {
    return (
      <AppShell user={currentUser} onLogout={() => {}}>
        <div className="p-8 text-center text-muted-foreground">หน้านี้ใช้ได้สำหรับงานเซฟตี้และผู้ดูแลระบบ</div>
      </AppShell>
    );
  }

  return (
    <AppShell user={currentUser} onLogout={() => {}}>
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <SafetyBackButton href="/safety" />
            <h1 className="text-2xl font-bold text-primary flex items-center gap-2">
              <FlaskConical className="h-7 w-7" />
              ตั้งแผงงานเซฟตี้
            </h1>
            <p className="text-muted-foreground mt-1">
              กำหนดรายการสารที่ต้องตรวจ ระยะหมดอายุผลตรวจ และรายการสิ่งของต้องห้ามก่อนขึ้นเรือ
              {canEditSubstances ? ' กดแก้ไขก่อน จึงจะเพิ่มรายการหรือเปลี่ยนตัวเลขได้' : ''}
            </p>
          </div>
          {canEditSubstances && (
            <div className="flex flex-wrap gap-2">
              {isEditing ? (
                <>
                  <Button type="button" variant="outline" onClick={handleCancelEdit} disabled={isSaving} className="gap-2">
                    <X className="h-4 w-4" /> ยกเลิก
                  </Button>
                  <Button type="button" onClick={handleSave} disabled={isSaving || isLoading} className="gap-2">
                    {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    บันทึก
                  </Button>
                </>
              ) : (
                <Button type="button" onClick={() => setIsEditing(true)} disabled={isLoading} className="gap-2">
                  <Pencil className="h-4 w-4" /> แก้ไข
                </Button>
              )}
            </div>
          )}
        </div>

        <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <Card className="h-full">
          <CardHeader>
            <CardTitle>รายการสาร (Substances)</CardTitle>
            <CardDescription>เพิ่ม/ลบแถวได้ตามนโยบายองค์กร</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {isLoading ? (
              <div className="py-12 flex justify-center text-muted-foreground">
                <Loader2 className="h-8 w-8 animate-spin" />
              </div>
            ) : (
              <>
                <div className="space-y-3">
                  {rows.length === 0 && (
                    <p className="text-sm text-muted-foreground italic">ยังไม่มีรายการ — กด &quot;เพิ่มสาร&quot; เพื่อเริ่ม</p>
                  )}
                  {rows.map((row, idx) => (
                    <div key={row.id} className="flex gap-2 items-end">
                      <div className="flex-1 space-y-1">
                        <Label className="text-xs text-muted-foreground">ชื่อสาร #{idx + 1}</Label>
                        <Input
                          value={row.label}
                          disabled={fieldsLocked}
                          onChange={(e) =>
                            setRows((r) => r.map((x) => (x.id === row.id ? { ...x, label: e.target.value } : x)))
                          }
                          placeholder="เช่น Amphetamine, Cannabis, ฯลฯ"
                        />
                      </div>
                      <Button type="button" variant="outline" size="icon" disabled={fieldsLocked} onClick={() => removeRow(row.id)} className="shrink-0">
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2 pt-2">
                  <Button type="button" variant="outline" onClick={addRow} disabled={fieldsLocked} className="gap-2">
                    <Plus className="h-4 w-4" /> เพิ่มสาร
                  </Button>
                  {isEditing && (
                    <Button type="button" onClick={handleSave} disabled={isSaving} className="gap-2">
                      {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                      บันทึกการตั้งค่า
                    </Button>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card className="h-full">
          <CardHeader>
            <CardTitle>ระยะเวลาหมดอายุผลตรวจ</CardTitle>
            <CardDescription>
              นับจากวันตรวจ ตรวจวันที่ 1 และตั้ง 3 วัน จะหมดอายุวันที่ 4 ถ้ายังไม่บันทึก ระบบใช้ {DRUG_TEST_VALIDITY_DAYS} วัน
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="drug-validity-days">จำนวนวันก่อนหมดอายุ</Label>
              <Input
                id="drug-validity-days"
                type="number"
                inputMode="numeric"
                min={1}
                max={DRUG_TEST_VALIDITY_DAYS_MAX}
                step={1}
                value={validityDaysInput}
                disabled={fieldsLocked}
                onChange={(e) => setValidityDaysInput(e.target.value)}
              />
            </div>
            {isEditing && (
              <Button type="button" onClick={handleSave} disabled={isSaving || isLoading} className="gap-2">
                {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                บันทึกการตั้งค่า
              </Button>
            )}
          </CardContent>
        </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>เกณฑ์อุณหภูมิ ความดัน และแอลกอฮอล์</CardTitle>
            <CardDescription>
              ไม่ผ่านเมื่อต่ำกว่าค่าต่ำสุด หรือเกินค่าสูงสุด ค่าที่กรอกได้คืออุณหภูมิ 34–42 °C ความดันตัวบน 60–250 ตัวล่าง 40–150 และแอลกอฮอล์ 0–500 mg%
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label>อุณหภูมิต่ำสุด ไม่ผ่านเมื่อต่ำกว่า (°C)</Label>
              <Input value={minTempInput} disabled={fieldsLocked} onChange={(e) => setMinTempInput(e.target.value)} inputMode="decimal" />
            </div>
            <div className="space-y-1">
              <Label>อุณหภูมิสูงสุด ไม่ผ่านเมื่อเกิน (°C)</Label>
              <Input value={maxTempInput} disabled={fieldsLocked} onChange={(e) => setMaxTempInput(e.target.value)} inputMode="decimal" />
            </div>
            <div className="space-y-1">
              <Label>ความดันตัวบนต่ำสุด ไม่ผ่านเมื่อต่ำกว่า</Label>
              <Input value={minSysInput} disabled={fieldsLocked} onChange={(e) => setMinSysInput(e.target.value)} inputMode="numeric" />
            </div>
            <div className="space-y-1">
              <Label>ความดันตัวบนสูงสุด ไม่ผ่านเมื่อเกิน</Label>
              <Input value={maxSysInput} disabled={fieldsLocked} onChange={(e) => setMaxSysInput(e.target.value)} inputMode="numeric" />
            </div>
            <div className="space-y-1">
              <Label>ความดันตัวล่างต่ำสุด ไม่ผ่านเมื่อต่ำกว่า</Label>
              <Input value={minDiaInput} disabled={fieldsLocked} onChange={(e) => setMinDiaInput(e.target.value)} inputMode="numeric" />
            </div>
            <div className="space-y-1">
              <Label>ความดันตัวล่างสูงสุด ไม่ผ่านเมื่อเกิน</Label>
              <Input value={maxDiaInput} disabled={fieldsLocked} onChange={(e) => setMaxDiaInput(e.target.value)} inputMode="numeric" />
            </div>
            <div className="space-y-1">
              <Label>แอลกอฮอล์ต่ำสุด ไม่ผ่านเมื่อต่ำกว่า (mg%)</Label>
              <Input value={minAlcoholInput} disabled={fieldsLocked} onChange={(e) => setMinAlcoholInput(e.target.value)} inputMode="decimal" />
            </div>
            <div className="space-y-1">
              <Label>แอลกอฮอล์สูงสุด ไม่ผ่านเมื่อเกิน (mg%)</Label>
              <Input value={maxAlcoholInput} disabled={fieldsLocked} onChange={(e) => setMaxAlcoholInput(e.target.value)} inputMode="decimal" />
            </div>
            {isEditing && (
              <div className="sm:col-span-2">
                <Button type="button" onClick={handleSave} disabled={isSaving || isLoading} className="gap-2">
                  {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  บันทึกเกณฑ์
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>รายการสิ่งของต้องห้าม</CardTitle>
            <CardDescription>ใช้เป็นเช็คลิสตอนตรวจก่อนขึ้นเรือ ใส่ชื่อและรายละเอียดได้ รายการยาใช้เลือก ไม่มี หรือ สำแดงแล้ว</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-3">
              {prohibitedRows.length === 0 && (
                <p className="text-sm text-muted-foreground italic">ยังไม่มีรายการ — กดเพิ่มสิ่งของต้องห้าม</p>
              )}
              {prohibitedRows.map((row, idx) => (
                <div key={row.id} className="grid gap-2 rounded-md border p-3 md:grid-cols-[minmax(10rem,14rem)_1fr_auto] md:items-end">
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">
                      {row.kind === 'medicine' ? `ยา #${idx + 1}` : `รายการ #${idx + 1}`}
                    </Label>
                    <Input
                      value={row.label}
                      disabled={fieldsLocked}
                      onChange={(e) =>
                        setProhibitedRows((r) => r.map((x) => (x.id === row.id ? { ...x, label: e.target.value } : x)))
                      }
                      placeholder={row.kind === 'medicine' ? 'เช่น ยาประจำตัว' : 'เช่น มีด / ของมีคม'}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">รายละเอียด</Label>
                    <Input
                      value={row.details || ''}
                      disabled={fieldsLocked}
                      onChange={(e) =>
                        setProhibitedRows((r) => r.map((x) => (x.id === row.id ? { ...x, details: e.target.value } : x)))
                      }
                      placeholder={row.kind === 'medicine' ? 'เช่น แยกจากของต้องห้าม และบันทึกชื่อยาเมื่อสำแดง' : 'สิ่งที่ครอบคลุมในรายการนี้'}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    disabled={fieldsLocked}
                    onClick={() => setProhibitedRows((r) => r.filter((x) => x.id !== row.id))}
                    className="shrink-0"
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                className="gap-2"
                disabled={fieldsLocked}
                onClick={() => {
                  const id =
                    typeof crypto !== 'undefined' && crypto.randomUUID
                      ? crypto.randomUUID()
                      : `ban_${Date.now()}`;
                  setProhibitedRows((r) => [...r, { id, label: '', details: '', kind: 'check' }]);
                }}
              >
                <Plus className="h-4 w-4" /> เพิ่มสิ่งของต้องห้าม
              </Button>
              <Button
                type="button"
                variant="outline"
                className="gap-2"
                disabled={fieldsLocked}
                onClick={() => {
                  const id =
                    typeof crypto !== 'undefined' && crypto.randomUUID
                      ? crypto.randomUUID()
                      : `med_${Date.now()}`;
                  setProhibitedRows((r) => [...r, { id, label: 'ยาประจำตัว', details: '', kind: 'medicine' }]);
                }}
              >
                <Plus className="h-4 w-4" /> เพิ่มรายการยา
              </Button>
              {isEditing && (
                <Button type="button" onClick={handleSave} disabled={isSaving} className="gap-2">
                  {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  บันทึกการตั้งค่า
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
