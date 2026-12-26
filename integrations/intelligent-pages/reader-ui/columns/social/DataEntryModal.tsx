import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent, ReactElement } from "react";
import { formatCount, getTodayDateStr, isValidDateStr } from "./analytics";
import { combineFollowerFiles, parseCsvOrTsv, parseFollowerInteger } from "./csv";
import { PLATFORMS, PLATFORM_MAP } from "./platforms";
import type { FollowersData, ImportEntry, PlatformId } from "./types";

export type EntryModalTab = "manual" | "import";

export interface DataEntryModalProps {
  readonly open: boolean;
  readonly initialTab: EntryModalTab;
  readonly initialDate: string;
  readonly initialPlatform: PlatformId;
  readonly existingData: FollowersData;
  readonly isSaving: boolean;
  readonly saveError?: string;
  readonly onClose: () => void;
  readonly onManualSubmit: (
    date: string,
    platform: PlatformId,
    count: number,
  ) => Promise<boolean>;
  readonly onImportSubmit: (entries: readonly ImportEntry[]) => Promise<boolean>;
  readonly onCopyTemplate: () => Promise<void>;
}

export function DataEntryModal({
  open,
  initialTab,
  initialDate,
  initialPlatform,
  existingData,
  isSaving,
  saveError,
  onClose,
  onManualSubmit,
  onImportSubmit,
  onCopyTemplate,
}: DataEntryModalProps): ReactElement | null {
  const [tab, setTab] = useState<EntryModalTab>(initialTab);
  const [date, setDate] = useState<string>(initialDate || getTodayDateStr());
  const [platform, setPlatform] = useState<PlatformId>(initialPlatform);
  const [countInput, setCountInput] = useState<string>("");
  const [manualError, setManualError] = useState<string | null>(null);

  const [rawImportText, setRawImportText] = useState<string>("");
  const [fileReadError, setFileReadError] = useState<string | null>(null);
  const fileRequest = useRef(0);
  const [reading, setReading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const existingDataRef = useRef<FollowersData>(existingData);
  existingDataRef.current = existingData;

  useEffect(() => {
    if (!open) {
      return;
    }
    fileRequest.current++;
    setReading(false);
    setTab(initialTab);
    const nextDate = isValidDateStr(initialDate) ? initialDate : getTodayDateStr();
    setDate(nextDate);
    setPlatform(initialPlatform);
    const existingCount = existingDataRef.current[initialPlatform][nextDate];
    setCountInput(existingCount !== undefined ? String(existingCount) : "");
    setManualError(null);
    setFileReadError(null);
  }, [open, initialTab, initialDate, initialPlatform]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !isSaving) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, isSaving, onClose]);

  const existingValueForManual = useMemo(() => {
    if (!isValidDateStr(date)) {
      return undefined;
    }
    return existingData[platform][date];
  }, [date, existingData, platform]);

  const parseResult = useMemo(() => {
    if (rawImportText.trim().length === 0) {
      return null;
    }
    return parseCsvOrTsv(rawImportText, existingData);
  }, [existingData, rawImportText]);

  if (!open) {
    return null;
  }

  const handlePlatformChange = (nextPlatform: PlatformId): void => {
    setPlatform(nextPlatform);
    setManualError(null);
    if (isValidDateStr(date)) {
      const val = existingData[nextPlatform][date];
      setCountInput(val !== undefined ? String(val) : "");
    }
  };

  const handleDateChange = (nextDate: string): void => {
    setDate(nextDate);
    setManualError(null);
    if (isValidDateStr(nextDate)) {
      const val = existingData[platform][nextDate];
      setCountInput(val !== undefined ? String(val) : "");
    }
  };

  const handleManualFormSubmit = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setManualError(null);

    if (!isValidDateStr(date)) {
      setManualError("请选择有效的日期（YYYY-MM-DD），未修改已有记录。");
      return;
    }

    const parsedCount = parseFollowerInteger(countInput);
    if (parsedCount === null) {
      setManualError("粉丝总数必须为非负整数，未修改已有记录。");
      return;
    }

    const ok = await onManualSubmit(date, platform, parsedCount);
    if (ok) {
      onClose();
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (!files.length) return;
    const request = ++fileRequest.current;
    setFileReadError(null);
    setRawImportText("");
    setReading(true);
    try {
      if (files.reduce((sum,f)=>sum+f.size,0)>4*1024*1024) throw Error("本次文件合计超过 4 MB，请分批选择。");
      const merged = combineFollowerFiles(await Promise.all(files.map(file=>file.text())));
      if (request === fileRequest.current) setRawImportText(merged);
    } catch (error) {
      if (request === fileRequest.current) setFileReadError(error instanceof Error && !(error instanceof SyntaxError)
        ? error.message : "文件格式无效，请选择原应用导出的 CSV、TSV 或平台记录 JSON。");
    } finally {
      if (request === fileRequest.current) setReading(false);
    }
  };

  const handleConfirmImport = async (): Promise<void> => {
    if (
      parseResult === null ||
      parseResult.errors.length > 0 ||
      parseResult.entries.length === 0
    ) {
      return;
    }
    const ok = await onImportSubmit(parseResult.entries);
    if (ok) {
      setRawImportText("");
      onClose();
    }
  };

  const canImport =
    !reading && parseResult !== null &&
    parseResult.errors.length === 0 &&
    parseResult.entries.length > 0 &&
    !isSaving;

  return (
    <div
      className="ag-social-fl__modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="填报或导入粉丝数据"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) {
          onClose();
        }
      }}
    >
      <div className="ag-social-fl__modal">
        <div className="ag-social-fl__modal-header">
          <div className="ag-social-fl__tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "manual"}
              className={`ag-social-fl__tab ${tab === "manual" ? "ag-social-fl__tab--active" : ""}`}
              onClick={() => setTab("manual")}
            >
              按日手动填报
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "import"}
              className={`ag-social-fl__tab ${tab === "import" ? "ag-social-fl__tab--active" : ""}`}
              onClick={() => setTab("import")}
            >
              CSV / TSV 批量导入
            </button>
          </div>
          <button
            type="button"
            className="ag-social-fl__btn ag-social-fl__btn--ghost"
            onClick={onClose}
            disabled={isSaving}
            aria-label="关闭弹窗"
          >
            关闭
          </button>
        </div>

        <div className="ag-social-fl__modal-body">
          {saveError && <p className="ag-social-fl__notice ag-social-fl__notice--error" role="alert">{saveError}</p>}
          {reading && <p role="status">正在核对文件…</p>}
          {tab === "manual" ? (
            <form
              className="ag-social-fl__form"
              onSubmit={(e) => {
                void handleManualFormSubmit(e);
              }}
            >
              <div className="ag-social-fl__field">
                <label className="ag-social-fl__label" htmlFor="ag-fl-date">
                  日期
                </label>
                <input
                  id="ag-fl-date"
                  type="date"
                  className="ag-social-fl__input"
                  value={date}
                  onChange={(e) => handleDateChange(e.target.value)}
                  required
                  disabled={isSaving}
                />
              </div>

              <div className="ag-social-fl__field">
                <label className="ag-social-fl__label" htmlFor="ag-fl-platform">
                  平台
                </label>
                <select
                  id="ag-fl-platform"
                  className="ag-social-fl__input"
                  value={platform}
                  onChange={(e) =>
                    handlePlatformChange(e.target.value as PlatformId)
                  }
                  disabled={isSaving}
                >
                  {PLATFORMS.map((meta) => (
                    <option key={meta.id} value={meta.id}>
                      {meta.name}（{meta.id}）
                    </option>
                  ))}
                </select>
              </div>

              <div className="ag-social-fl__field">
                <label className="ag-social-fl__label" htmlFor="ag-fl-count">
                  当日粉丝总数
                </label>
                <input
                  id="ag-fl-count"
                  type="text"
                  inputMode="numeric"
                  className="ag-social-fl__input"
                  placeholder="请输入非负整数"
                  value={countInput}
                  onChange={(e) => {
                    setCountInput(e.target.value);
                    setManualError(null);
                  }}
                  required
                  disabled={isSaving}
                />
              </div>

              {existingValueForManual !== undefined && (
                <div className="ag-social-fl__notice ag-social-fl__notice--warn">
                  {PLATFORM_MAP[platform].name} 在 {date} 已有快照（
                  {formatCount(existingValueForManual)}），提交后将覆盖原记录。
                </div>
              )}

              {manualError !== null && (
                <div className="ag-social-fl__notice ag-social-fl__notice--error">
                  {manualError}
                </div>
              )}

              <div className="ag-social-fl__modal-footer">
                <button
                  type="button"
                  className="ag-social-fl__btn"
                  onClick={onClose}
                  disabled={isSaving}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="ag-social-fl__btn ag-social-fl__btn--primary"
                  disabled={isSaving}
                >
                  {isSaving
                    ? "保存中..."
                    : existingValueForManual !== undefined
                      ? "确认覆盖保存"
                      : "保存快照"}
                </button>
              </div>
            </form>
          ) : (
            <div className="ag-social-fl__import">
              <div className="ag-social-fl__import-guide">
                <p>
                  每行 3 列（支持逗号 CSV 或制表符 TSV，首行表头可自动识别）：
                  <strong>日期（YYYY-MM-DD）、平台、粉丝总数（非负整数）</strong>。
                </p>
                <p>
                  支持平台标识或名称：
                  <code>bilibili</code>（B站）、<code>xhs</code>（小红书）、
                  <code>douyin</code>（抖音）、<code>channels</code>（视频号）、
                  <code>wechat</code>（公众号）、<code>youtube</code>（YouTube）。
                </p>
                <p>
                  同平台重复日期将覆盖原记录；若存在任意格式错误，本次导入将被拒绝且
                  <strong>不会覆盖已有记录</strong>。
                </p>
              </div>

              <div className="ag-social-fl__import-actions">
                <button
                  type="button"
                  className="ag-social-fl__btn"
                  onClick={() => {
                    void onCopyTemplate();
                  }}
                  disabled={isSaving}
                >
                  复制导入模板
                </button>
                <button
                  type="button"
                  className="ag-social-fl__btn"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isSaving}
                >
                  选择 CSV、TSV 或 JSON 文件（可多选）
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".json,.csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
                  className="ag-social-fl__file-input"
                  onChange={handleFileChange}
                />
                {rawImportText.length > 0 && (
                  <button
                    type="button"
                    className="ag-social-fl__btn ag-social-fl__btn--ghost"
                    onClick={() => {
                      setRawImportText("");
                      setFileReadError(null);
                    }}
                    disabled={isSaving}
                  >
                    清空
                  </button>
                )}
              </div>

              {fileReadError !== null && (
                <div className="ag-social-fl__notice ag-social-fl__notice--error">
                  {fileReadError}
                </div>
              )}

              <textarea
                className="ag-social-fl__textarea"
                rows={8}
                placeholder="在此粘贴 CSV 或 TSV 内容，例如表头：日期,平台,粉丝总数"
                value={rawImportText}
                onChange={(e) => {
                  ++fileRequest.current;
                  setReading(false);
                  setRawImportText(e.target.value);
                  setFileReadError(null);
                }}
                disabled={isSaving}
              />

              {parseResult !== null && (
                <div className="ag-social-fl__import-preview">
                  <div className="ag-social-fl__preview-stats">
                    <span>
                      识别格式：{parseResult.delimiter.toUpperCase()}
                      {parseResult.hasHeader ? "（已跳过表头）" : ""}
                    </span>
                    <span>数据行：{parseResult.totalDataRows}</span>
                    <span>有效：{parseResult.entries.length}</span>
                    <span>新增：{parseResult.newCount}</span>
                    <span>覆盖已有：{parseResult.overwriteCount}</span>
                    {parseResult.inBatchDuplicateCount > 0 && (
                      <span>
                        批内重复覆盖：{parseResult.inBatchDuplicateCount}
                      </span>
                    )}
                  </div>

                  {parseResult.errors.length > 0 ? (
                    <div className="ag-social-fl__notice ag-social-fl__notice--error">
                      <div className="ag-social-fl__error-title">
                        发现 {parseResult.errors.length}{" "}
                        处错误，已禁止导入以保护已有记录：
                      </div>
                      <ul className="ag-social-fl__error-list">
                        {parseResult.errors.slice(0, 30).map((err) => (
                          <li key={`err-${err.lineNumber}`}>
                            第 {err.lineNumber} 行：{err.message}
                          </li>
                        ))}
                      </ul>
                      {parseResult.errors.length > 30 && (
                        <div className="ag-social-fl__error-more">
                          其余 {parseResult.errors.length - 30} 处错误已省略，请修正后重试。
                        </div>
                      )}
                    </div>
                  ) : parseResult.entries.length === 0 ? (
                    <div className="ag-social-fl__notice ag-social-fl__notice--warn">
                      未解析到任何有效数据行，请至少提供一条完整记录。
                    </div>
                  ) : (
                    <div className="ag-social-fl__notice ag-social-fl__notice--ok">
                      校验通过：将写入 {parseResult.newCount} 条新记录
                      {parseResult.overwriteCount > 0
                        ? `，覆盖 ${parseResult.overwriteCount} 条已有记录`
                        : ""}
                      。
                    </div>
                  )}
                </div>
              )}

              <div className="ag-social-fl__modal-footer">
                <button
                  type="button"
                  className="ag-social-fl__btn"
                  onClick={onClose}
                  disabled={isSaving}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="ag-social-fl__btn ag-social-fl__btn--primary"
                  disabled={!canImport}
                  onClick={() => {
                    void handleConfirmImport();
                  }}
                >
                  {isSaving
                    ? "导入中..."
                    : `确认导入${parseResult && parseResult.entries.length > 0 ? `（${parseResult.entries.length} 条）` : ""}`}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
