import { useId, useState } from "react";
import { Button } from "@/shared/components/ui/button";
import { Combobox } from "@/shared/components/ui/combobox";
import { Modal } from "@/shared/components/ui/modal";
import { Checkbox, SelectField } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { useDebouncedValue } from "@/shared/hooks/use-debounced-value";
import {
  buildingLookup,
  LAST_BUILDING_PAGE,
  type BuildingCandidate,
  type BuildingLedger,
  type BuildingUnit,
  type BuildingArea,
} from "../api/building-lookup.api";
import { useBuildingLookup } from "../hooks/use-building-lookup";
import { ADDRESS_DEBOUNCE_MS } from "../hooks/use-address-autocomplete";
import { useAddressSession } from "../model/address-rate-limit";
import { propertyAreaError, type PropertyFormValues } from "../model/form";

type Field =
  | "address"
  | "addressDetail"
  | "landAreaSqm"
  | "grossFloorAreaSqm"
  | "exclusiveAreaSqm"
  | "supplyAreaSqm";
type Props = {
  values: Pick<PropertyFormValues, Field>;
  onApply: (patch: Partial<Record<Field, string>>) => void;
  onClose: () => void;
};

export function usePropertyBuildingLookup({
  disabled,
  ...props
}: Omit<Props, "onClose"> & { disabled: boolean }) {
  const session = useAddressSession();
  const [opened, setOpened] = useState<object | null>(null);
  const close = () => setOpened(null);
  return {
    button: (
      <Button
        variant="outlined"
        size="sm"
        disabled={disabled || !session}
        onClick={() => setOpened(session)}
      >
        건물·면적 조회
      </Button>
    ),
    dialog:
      !disabled && opened !== null && opened === session ? (
        <Lookup
          {...props}
          onClose={close}
          onApply={(patch) => {
            props.onApply(patch);
            close();
          }}
        />
      ) : null,
  };
}

function Lookup(props: Props) {
  const inputId = useId();
  const [page, setPage] = useState(0);
  function movePage(next: number) {
    setPage(next);
    document.getElementById(inputId)?.focus();
  }
  const [text, setText] = useState(props.values.address);
  const [composing, setComposing] = useState(false);
  const [candidate, setCandidate] = useState<BuildingCandidate>();
  const term = composing || candidate ? "" : text.trim();
  const settled = useDebouncedValue(term, ADDRESS_DEBOUNCE_MS);
  const search = useBuildingLookup(
    ["search", term, page],
    (signal) => buildingLookup.search(term, page, signal),
    term === settled && term.length >= 2 && term.length <= 100,
  );
  const options =
    search.result?.items.map((item, i) => ({
      id: String(i),
      label: [item.roadAddress, item.buildingName].filter(Boolean).join(" · "),
      description: item.jibunAddress,
    })) ?? [];
  return (
    <Modal
      isOpen
      title="건물·면적 조회"
      size="form"
      onClose={props.onClose}
      footer={
        <>
          {!candidate && (page > 0 || search.hasNext) ? (
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outlined"
                disabled={page === 0 || search.pending}
                onClick={() => movePage(page - 1)}
              >
                이전
              </Button>
              <span aria-live="polite" className="text-caption">
                {page + 1}쪽
              </span>
              <Button
                size="sm"
                variant="outlined"
                disabled={!search.hasNext || search.pending || page >= LAST_BUILDING_PAGE}
                onClick={() => movePage(page + 1)}
              >
                다음
              </Button>
            </div>
          ) : null}
          <Button variant="cancel" onClick={props.onClose}>
            닫기
          </Button>
        </>
      }
    >
      <div className="grid min-h-80 content-start gap-4 text-body text-ink">
        <Combobox
          id={inputId}
          label="주소 또는 건물명"
          listLabel="공식 건물 후보"
          value={text}
          maxLength={100}
          hint="두 글자 이상 입력하고 건물을 선택해 주세요."
          listPosition="inline"
          onComposingChange={setComposing}
          onValueChange={(value) => {
            setText(value);
            setPage(0);
            setCandidate(undefined);
          }}
          onSelect={(option) => {
            const item = search.result?.items[Number(option.id)];
            if (item) {
              setCandidate(item);
              setText(item.roadAddress);
            }
          }}
          options={options}
          liveMessage={options.length ? "공식 건물 후보 " + options.length + "건" : ""}
        />
        {search.notice}
        {candidate ? (
          <Register key={candidate.buildingKey} {...props} building={candidate} />
        ) : null}
      </div>
    </Modal>
  );
}

type BuildingProps = Props & { building: BuildingCandidate };
function addressesConflict(building: BuildingCandidate, ledger: BuildingLedger) {
  const normalize = (text: string) => text.normalize("NFKC").trim().replace(/\s+/gu, " ");
  return (["roadAddress", "jibunAddress"] as const).some((field) => {
    const candidateAddress = building[field];
    const ledgerAddress = ledger[field];
    return (
      candidateAddress && ledgerAddress && normalize(candidateAddress) !== normalize(ledgerAddress)
    );
  });
}

function Register(props: BuildingProps) {
  const { building } = props;
  const [index, setIndex] = useState("");
  const register = useBuildingLookup(["register", building.buildingKey], (signal) =>
    buildingLookup.register(building.buildingKey, signal),
  );
  const items = register.result?.items ?? [];
  const ledger = index ? items[Number(index)] : undefined;
  return (
    <>
      <p className="text-caption text-ink-2">
        {[building.buildingName, building.jibunAddress].filter(Boolean).join(" · ")}
      </p>
      {register.notice}
      {items.length > 0 ? (
        <SelectField
          label="건축물대장 동 선택"
          value={index}
          onValueChange={setIndex}
          options={[
            { value: "", label: "대장 선택 없이 호실 찾기" },
            ...items.map((row, i) => ({
              value: String(i),
              label:
                [
                  row.buildingName,
                  row.dongName,
                  row.ledgerKind,
                  row.mainAttach === "ATTACHED" ? "부속 건물" : null,
                  row.mainPurpose,
                  row.roadAddress ?? row.jibunAddress,
                ]
                  .filter(Boolean)
                  .join(" · ") || "표제부 " + (i + 1),
            })),
          ]}
        />
      ) : null}
      {ledger && (ledger.roadAddress || ledger.jibunAddress) ? (
        <p className="text-caption text-ink-2">
          건축물대장 주소 · {[ledger.roadAddress, ledger.jibunAddress].filter(Boolean).join(" · ")}
        </p>
      ) : null}
      {ledger && addressesConflict(building, ledger) ? (
        <p role="alert" className="text-caption text-danger">
          검색한 주소와 건축물대장 주소가 달라 면적을 반영할 수 없습니다. 다른 동을 선택하거나 직접
          입력해 주세요.
        </p>
      ) : (
        <Units key={index} {...props} ledger={ledger} />
      )}
    </>
  );
}

function Units(props: BuildingProps & { ledger?: BuildingLedger }) {
  const { building, ledger } = props;
  const [composing, setComposing] = useState(false);
  const [dong, setDong] = useState(ledger?.dongName ?? "");
  const [unit, setUnit] = useState<BuildingUnit>();
  const [manual, setManual] = useState("");
  const key = building.buildingKey;
  const settledDong = useDebouncedValue(dong, ADDRESS_DEBOUNCE_MS);
  const units = useBuildingLookup(
    ["units", key, dong],
    (signal) => buildingLookup.units(key, dong.trim() || undefined, signal),
    !composing && dong === settledDong,
  );
  const rows = (units.result?.items ?? []).filter(
    (row) =>
      (!ledger?.buildingName || !row.buildingName || row.buildingName === ledger.buildingName) &&
      (!dong.trim() || row.dongName === dong.trim()),
  );
  const selectedIndex = rows.findIndex((row) => row === unit);
  const labels = rows.map((item) =>
    [item.buildingName, item.dongName, item.unitName, ...item.floorNames]
      .filter(Boolean)
      .join(" · "),
  );
  const area = useBuildingLookup(
    ["unit-area", key, unit],
    (signal) => {
      if (!unit) throw new Error();
      return buildingLookup.area(key, unit, signal);
    },
    !!unit,
  );
  const match = area.result?.items[0];
  const confirmed =
    unit &&
    match &&
    area.result?.complete &&
    area.result.items.length === 1 &&
    match.unitName === unit.unitName &&
    (!unit.dongName || match.dongName === unit.dongName) &&
    (!ledger?.buildingName || match.buildingName === ledger.buildingName) &&
    (!unit.buildingName || match.buildingName === unit.buildingName)
      ? match
      : undefined;
  return (
    <>
      {!ledger?.dongName && !dong && units.result?.dongNames.length ? (
        <SelectField
          label="조회된 동"
          value=""
          onValueChange={(value) => {
            setDong(value);
            setUnit(undefined);
            setManual("");
          }}
          placeholder="동 선택"
          options={units.result.dongNames.map((name) => ({ value: name, label: name }))}
        />
      ) : null}
      {!ledger?.dongName && (
        <TextField
          label="동으로 좁히기"
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}
          value={dong}
          autoComplete="off"
          maxLength={50}
          onValueChange={(value) => {
            setDong(value);
            setUnit(undefined);
            setManual("");
          }}
        />
      )}
      {units.notice}
      {rows.length > 0 ? (
        <SelectField
          label="호실 선택"
          value={selectedIndex < 0 ? "" : String(selectedIndex)}
          onValueChange={(value) => {
            setUnit(value ? rows[Number(value)] : undefined);
            setManual("");
          }}
          options={[
            { value: "", label: "호실을 선택해 주세요" },
            ...labels.map((label, i) => ({ value: String(i), label })),
          ]}
        />
      ) : null}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
        <TextField
          label="목록에 없는 호실"
          autoComplete="off"
          maxLength={50}
          placeholder="예: 503호"
          value={manual}
          onValueChange={(value) => {
            setManual(value);
            setUnit(undefined);
          }}
        />
        <Button
          variant="outlined"
          disabled={!manual.trim() || composing}
          onClick={() =>
            setUnit({
              dongName: dong.trim() || undefined,
              unitName: manual.trim(),
              buildingName: ledger?.buildingName,
            })
          }
        >
          호실 조회
        </Button>
      </div>
      {area.notice}
      {area.result?.items.length && !confirmed ? (
        <p role="status">
          호실을 하나로 확인할 수 없습니다. 동·호를 확인하거나 면적을 직접 입력해 주세요.
        </p>
      ) : null}
      <Preview
        key={JSON.stringify([dong, unit, confirmed])}
        pending={area.pending}
        {...props}
        area={confirmed}
      />
    </>
  );
}

function Preview({
  values,
  onApply,
  building,
  ledger,
  area,
  pending,
}: BuildingProps & {
  ledger?: BuildingLedger;
  pending: boolean;
  area?: BuildingUnit & { exclusiveArea: BuildingArea; supplyArea: BuildingArea };
}) {
  const [approved, setApproved] = useState<Props["values"]>();
  const replace = approved === values;
  const detail = [area?.dongName ?? ledger?.dongName, area?.unitName].filter(Boolean).join(" ");
  const fields: { field: Field; label: string; value?: string; display: string }[] = [
    { field: "address", label: "주소", value: building.roadAddress, display: building.roadAddress },
  ];
  if (detail)
    fields.push({ field: "addressDetail", label: "상세 주소", value: detail, display: detail });
  function add(field: Field, label: string, item?: BuildingArea) {
    if (!item) return;
    const value = typeof item.sqm === "number" && !item.reasonCode ? String(item.sqm) : undefined;
    const problem = value ? propertyAreaError(label, value) : undefined;
    fields.push({
      field,
      label,
      value: problem ? undefined : value,
      display: value
        ? value +
          "㎡" +
          (typeof item.pyeong === "number" ? " (" + item.pyeong + "평)" : "") +
          (problem ? ` · 자동 반영 제외. ${problem}` : "")
        : item.reasonCode === "AMBIGUOUS"
          ? "확인 필요 · 직접 입력"
          : "공식 자료 없음 · 직접 입력",
    });
  }
  add("landAreaSqm", "대지면적", ledger?.landArea);
  add("grossFloorAreaSqm", "연면적", ledger?.grossFloorArea);
  add("exclusiveAreaSqm", "전용면적", area?.exclusiveArea);
  add("supplyAreaSqm", "공급면적", area?.supplyArea);
  const [excluded, setExcluded] = useState<Partial<Record<Field, boolean>>>({});
  const changes = fields.filter(
    ({ field, value }) => !excluded[field] && value && value !== values[field],
  );
  const overwrite = changes.some(({ field }) => values[field].trim());
  return (
    <div className="grid gap-3 rounded-card-flat border border-line p-4">
      <h3 className="font-bold">반영할 공식 자료</h3>
      {fields.map(({ field, label, display, value }) => (
        <div key={field} className="grid grid-cols-[auto_1fr] gap-3 text-caption">
          {field.endsWith("Sqm") && value && values[field] !== value ? (
            <Checkbox
              label={label + " 반영"}
              checked={!excluded[field]}
              onCheckedChange={(checked) => {
                setApproved(undefined);
                setExcluded((current) => ({ ...current, [field]: !checked }));
              }}
            />
          ) : (
            <span className="text-ink-2">{label}</span>
          )}
          <span className="break-words text-right">
            {!excluded[field] && values[field].trim() && value && values[field] !== value
              ? values[field] + " → "
              : null}
            {display}
          </span>
        </div>
      ))}
      <p className="text-caption text-ink-2">
        자동 반영에서 제외하거나 직접 입력해야 하는 면적은 기존 값을 유지합니다. 저장 전에 이 건물과
        맞는지 확인해 주세요.
      </p>
      {overwrite ? (
        <Checkbox
          checked={replace}
          onCheckedChange={(checked) => setApproved(checked ? values : undefined)}
          label="위에 표시된 기존 값을 바꿉니다"
        />
      ) : null}
      <Button
        disabled={pending || !changes.length || (overwrite && !replace)}
        onClick={() =>
          onApply(Object.fromEntries(changes.map(({ field, value }) => [field, value])))
        }
      >
        매물에 반영
      </Button>
    </div>
  );
}
