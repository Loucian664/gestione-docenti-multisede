import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { absencesByReason, autoAssignPlan, classShifts, coverageNeeds, groupSubjectChoices, eccedenteLines, isCovered, rankSubstitutes, type CoverageNeed } from "./coverage.ts";
import { assemblySummary, dailySheetText, eccedenteXlsx } from "./export.ts";
import type { PersistedData, Teacher, TimetableSlot } from "./types.ts";

function teacher(
  id: string,
  lastName: string,
  role: Teacher["role"] = "cattedra",
  subjects: string[] = ["Italiano"],
): Teacher {
  return {
    id,
    lastName,
    firstName: "X",
    subjects,
    weeklyHours: 18,
    role,
    notes: "",
    color: "#3d5a4c",
    assignedClassIds: [],
  };
}

function slot(classId: string, periodId: string, teacherId: string, subject = "Italiano"): TimetableSlot {
  return {
    id: `slot-${classId}-1-${periodId}-${teacherId}`,
    day: 1,
    periodId,
    classId,
    teacherId,
    subject,
  };
}

function data(over: Partial<PersistedData> = {}): PersistedData {
  const settings: PersistedData["settings"] = {
    schoolName: "Test",
    plesso: "Test",
    schoolYear: "2026/2027",
    responsabile: "",
    days: [1, 2, 3, 4, 5],
    periods: [
      { id: "p1", index: 1, label: "1ª ora", start: "08:00", end: "08:55" },
      { id: "p2", index: 2, label: "2ª ora", start: "08:55", end: "09:50" },
      { id: "p3", index: 3, label: "3ª ora", start: "10:05", end: "11:00" },
      { id: "p4", index: 4, label: "4ª ora", start: "11:00", end: "11:55" },
      { id: "p5", index: 5, label: "5ª ora", start: "12:00", end: "12:55" },
      { id: "p6", index: 6, label: "6ª ora", start: "13:05", end: "14:00" },
    ],
  };
  return {
    settings,
    teachers: [],
    classes: [
      { id: "c-1A", name: "1ª A", grade: 1, section: "A", students: 18, tempo: "TN" },
      { id: "c-2A", name: "2ª A", grade: 2, section: "A", students: 20, tempo: "TN" },
    ],
    slots: [],
    absences: [],
    substitutions: [],
    selectedDate: "2026-09-07",
    ...over,
  };
}

function needFor(d: PersistedData): CoverageNeed {
  const needs = coverageNeeds(d, d.selectedDate);
  assert.ok(needs[0], "expected at least one coverage need");
  return needs[0];
}

describe("rankSubstitutes", () => {
  const hole = teacher("t-hole", "Buco");
  const potBusy = teacher("t-pot-busy", "PotBusy", "potenziamento", ["Potenziamento"]);
  const potFree = teacher("t-pot-free", "PotFree", "potenziamento", ["Potenziamento"]);
  const noOrario = teacher("t-new", "Nuovo");
  const busy = teacher("t-busy", "Impegnato", "cattedra", ["Matematica"]);
  const late = teacher("t-late", "Sesta");
  const absent = teacher("t-absent", "Assente");
  const early = teacher("t-early", "Anticipo");
  const stay = teacher("t-stay", "Resta");
  const sost = teacher("t-sost", "Sostegno", "sostegno", ["Sostegno"]);
  sost.assignedClassIds = ["c-1A"];

  const fixture = data({
    teachers: [absent, hole, potBusy, potFree, noOrario, busy, late, early, stay, sost],
    slots: [
      slot("c-1A", "p2", "t-absent"),
      slot("c-2A", "p1", "t-hole"),
      slot("c-2A", "p3", "t-hole"),
      slot("c-2A", "p2", "t-pot-busy", "Potenziamento"),
      slot("c-2A", "p2", "t-busy", "Matematica"),
      slot("c-2A", "p6", "t-late"),
      slot("c-2A", "p3", "t-early"),
      slot("c-2A", "p1", "t-stay"),
    ],
    absences: [
      {
        id: "a1",
        teacherId: "t-absent",
        dateFrom: "2026-09-07",
        dateTo: "2026-09-07",
        reason: "malattia",
        notes: "",
        allDay: true,
        periodIds: [],
      },
    ],
  });

  it("lists every teacher except the absent one", () => {
    const ranked = rankSubstitutes(fixture, needFor(fixture));
    const ids = ranked.map((r) => r.teacher.id).sort();
    assert.deepEqual(
      ids,
      ["t-busy", "t-early", "t-hole", "t-late", "t-new", "t-pot-busy", "t-pot-free", "t-sost", "t-stay"].sort(),
    );
  });

  it("puts the in-sede hole first (1ª e 3ª, libero alla 2ª)", () => {
    const ranked = rankSubstitutes(fixture, needFor(fixture));
    assert.equal(ranked[0]?.teacher.id, "t-hole");
    assert.equal(ranked[0]?.bucket, "buco");
    assert.ok(ranked[0]?.reasons.some((r) => /buco|tra due/i.test(r)));
  });

  it("ranks arriving one hour early / leaving one hour late after true holes", () => {
    const ranked = rankSubstitutes(fixture, needFor(fixture));
    const e = ranked.find((r) => r.teacher.id === "t-early");
    const s = ranked.find((r) => r.teacher.id === "t-stay");
    const holeIdx = ranked.findIndex((r) => r.teacher.id === "t-hole");
    const earlyIdx = ranked.findIndex((r) => r.teacher.id === "t-early");
    assert.ok(e && s);
    assert.equal(e.bucket, "pre-post");
    assert.equal(s.bucket, "pre-post");
    assert.ok(e.reasons.some((r) => /entrare un.ora prima/i.test(r)));
    assert.ok(s.reasons.some((r) => /uscire un.ora dopo/i.test(r)));
    assert.ok(earlyIdx > holeIdx);
  });

  it("does not treat a teacher only on 6ª as available for 2ª", () => {
    const ranked = rankSubstitutes(fixture, needFor(fixture));
    const row = ranked.find((r) => r.teacher.id === "t-late");
    assert.ok(row);
    assert.equal(row.bucket, "non-in-sede");
  });

  it("keeps potenziamento available even with a scheduled hour", () => {
    const ranked = rankSubstitutes(fixture, needFor(fixture));
    const pot = ranked.find((r) => r.teacher.id === "t-pot-busy");
    assert.ok(pot);
    assert.equal(pot.bucket, "potenziamento");
    assert.equal(pot.inferredType, "potenziamento");
  });

  it("includes teachers without a timetable", () => {
    const ranked = rankSubstitutes(fixture, needFor(fixture));
    const neu = ranked.find((r) => r.teacher.id === "t-new");
    assert.ok(neu);
    assert.equal(neu.bucket, "senza-orario");
  });

  it("does not put sostegno among recommended names", () => {
    const ranked = rankSubstitutes(fixture, needFor(fixture));
    const row = ranked.find((r) => r.teacher.id === "t-sost");
    assert.ok(row);
    assert.equal(row.bucket, "sostegno");
    assert.ok(ranked[0]?.teacher.id !== "t-sost");
    assert.ok(!["buco", "pre-post", "in-sede", "potenziamento", "sostegno-qui"].includes(row.bucket));
  });

  it("mette in evidenza il sostegno già in quell’ora e in quella classe", () => {
    const d = data({
      teachers: [teacher("t1", "Stella"), teacher("t-sos", "Pagani", "sostegno", ["Sostegno"]), teacher("t-hole", "Buco")],
      slots: [
        slot("c-3B", "p2", "t1", "Tecnologia"),
        slot("c-3B", "p2", "t-sos", "Sostegno"),
        slot("c-2A", "p1", "t-hole"),
        slot("c-2A", "p3", "t-hole"),
      ],
      absences: [
        {
          id: "a1",
          teacherId: "t1",
          dateFrom: "2026-09-07",
          dateTo: "2026-09-07",
          reason: "visita",
          notes: "",
          allDay: true,
          periodIds: [],
        },
      ],
    });
    const need = coverageNeeds(d, "2026-09-07").find((n) => n.slot.periodId === "p2")!;
    const ranked = rankSubstitutes(d, need);
    const sos = ranked.find((r) => r.teacher.id === "t-sos");
    const hole = ranked.find((r) => r.teacher.id === "t-hole");
    assert.equal(sos?.bucket, "sostegno-qui");
    assert.ok(sos && hole && ranked.indexOf(sos) > ranked.indexOf(hole));
    assert.equal(autoAssignPlan(d, "2026-09-07").some((s) => s.substituteId === "t-sos"), false);
  });

  it("il sostegno di una classe che entra dopo può coprire un’altra", () => {
    const d = data({
      teachers: [
        teacher("t1", "Lepri"),
        teacher("t2", "Stella"),
        teacher("t-sos", "Longhi", "sostegno", ["Sostegno"]),
      ],
      slots: [
        slot("c-1A", "p1", "t1", "Italiano"),
        slot("c-1A", "p2", "t1", "Italiano"),
        slot("c-1A", "p2", "t-sos", "Sostegno"),
        slot("c-1A", "p3", "t1", "Italiano"),
        slot("c-2A", "p2", "t2", "Tecnologia"),
      ],
      absences: [
        {
          id: "a1",
          teacherId: "t1",
          dateFrom: "2026-09-07",
          dateTo: "2026-09-07",
          reason: "assemblea_sindacale",
          notes: "",
          allDay: false,
          periodIds: ["p1", "p2"],
        },
        {
          id: "a2",
          teacherId: "t2",
          dateFrom: "2026-09-07",
          dateTo: "2026-09-07",
          reason: "visita",
          notes: "",
          allDay: true,
          periodIds: [],
        },
      ],
      substitutions: ["p1", "p2"].map((periodId) => ({
        id: `s-${periodId}`,
        date: "2026-09-07",
        periodId,
        classId: "c-1A",
        absentTeacherId: "t1",
        substituteId: null,
        type: "entra" as const,
        activity: "",
        notes: "",
        subject: "Italiano",
      })),
    });
    const need = coverageNeeds(d, "2026-09-07").find((n) => n.slot.classId === "c-2A")!;
    const row = rankSubstitutes(d, need).find((r) => r.teacher.id === "t-sos");
    assert.equal(row?.bucket, "sostegno-libera");
    assert.match(row?.reasons.join(" ") ?? "", /entra alla 3ª/);
    assert.equal(autoAssignPlan(d, "2026-09-07").some((s) => s.substituteId === "t-sos"), false);
  });

  it("lists busy cattedra after available names, not hidden", () => {
    const ranked = rankSubstitutes(fixture, needFor(fixture));
    const idxHole = ranked.findIndex((r) => r.teacher.id === "t-hole");
    const idxBusy = ranked.findIndex((r) => r.teacher.id === "t-busy");
    assert.ok(idxBusy > idxHole);
    assert.equal(ranked[idxBusy]?.bucket, "impegnato");
  });

  it("does not auto-assign sostegno, a busy cattedra, or someone far from sede", () => {
    const plan = autoAssignPlan(fixture, fixture.selectedDate);
    assert.equal(plan.length, 1);
    assert.equal(plan[0]?.substituteId, "t-hole");
  });
});

describe("classShifts", () => {
  const date = "2026-09-07";
  function absent(id: string) {
    return {
      id: `a-${id}`,
      teacherId: id,
      dateFrom: date,
      dateTo: date,
      reason: "assemblea_sindacale" as const,
      notes: "",
      allDay: true,
      periodIds: [] as string[],
    };
  }

  it("non fa entrare dopo se l’assenza non è assemblea", () => {
    const d = data({
      selectedDate: date,
      teachers: [teacher("t1", "Stella"), teacher("t3", "Cerri")],
      slots: [
        slot("c-2A", "p1", "t1", "Tecnologia"),
        slot("c-2A", "p2", "t1", "Tecnologia"),
        slot("c-2A", "p3", "t3", "Inglese"),
      ],
      absences: [
        {
          ...absent("t1"),
          reason: "visita",
          allDay: false,
          periodIds: ["p1", "p2"],
        },
      ],
    });
    assert.equal(classShifts(d, date).length, 0);
    const needs = coverageNeeds(d, date);
    assert.equal(needs.length, 2);
    assert.equal(needs.every((n) => !isCovered(n)), true);
  });

  it("entra alla 5ª se le prime quattro ore di 2A sono vuote", () => {
    const d = data({
      selectedDate: date,
      teachers: [teacher("t1", "Lepri"), teacher("t2", "Gilardi"), teacher("t3", "Cerri")],
      slots: [
        slot("c-2A", "p1", "t1"),
        slot("c-2A", "p2", "t2"),
        slot("c-2A", "p3", "t1"),
        slot("c-2A", "p4", "t2"),
        slot("c-2A", "p5", "t3"),
        slot("c-2A", "p6", "t3"),
      ],
      absences: [absent("t1"), absent("t2")],
    });
    const shifts = classShifts(d, date);
    assert.equal(shifts.length, 1);
    assert.equal(shifts[0]?.kind, "entra");
    assert.equal(shifts[0]?.phrase, "entra alla 5ª");
    assert.equal(shifts[0]?.applied, false);
    assert.equal(shifts[0]?.needs.length, 4);
  });

  it("esce alla 3ª se mancano solo le ultime ore", () => {
    const d = data({
      selectedDate: date,
      teachers: [teacher("t1", "Lepri"), teacher("t3", "Cerri")],
      slots: ["p1", "p2", "p3", "p4", "p5", "p6"].map((p, i) => slot("c-2A", p, i < 3 ? "t3" : "t1")),
      absences: [absent("t1")],
    });
    const shifts = classShifts(d, date);
    assert.equal(shifts.length, 1);
    assert.equal(shifts[0]?.phrase, "esce alla 3ª");
  });

  describe("materie solo per una parte della classe", () => {
    // 2A: sei ore al mattino e Latino alle 14:00, seguito solo da alcuni alunni
    function withLatin(groupSubjects: string[] | undefined, over: Partial<PersistedData>) {
      const d = data({ selectedDate: date, ...over });
      d.settings = {
        ...d.settings,
        groupSubjects,
        periods: [...d.settings.periods, { id: "p-mensa", index: 7, label: "14:00", start: "14:00", end: "15:00" }],
      };
      return d;
    }
    const teachers = [teacher("t1", "Lepri"), teacher("t3", "Cerri"), teacher("t-lat", "Albani")];
    const morning = ["p1", "p2", "p3", "p4", "p5", "p6"].map((p, i) => slot("c-2A", p, i < 5 ? "t3" : "t1"));
    const latin = slot("c-2A", "p-mensa", "t-lat", "Latino");

    it("propone le materie dell’orario, senza mensa e sostegno", () => {
      const d = withLatin(undefined, {
        teachers: [...teachers, teacher("t-sos", "Porcu", "sostegno", ["Sostegno"])],
        slots: [...morning, latin, slot("c-2A", "p1", "t-sos", "Sostegno"), slot("c-2A", "p-mensa", "t3", "Mensa")],
      });
      assert.deepEqual(groupSubjectChoices(d), ["Italiano", "Latino"]);
    });

    it("senza impostazione il Latino dopo la 6ª trattiene la classe", () => {
      const d = withLatin(undefined, { teachers, slots: [...morning, latin], absences: [absent("t1")] });
      assert.equal(classShifts(d, date).length, 0);
    });

    it("con Latino tra le materie la classe esce alla 5ª e resta chi lo frequenta", () => {
      const d = withLatin([" latino "], { teachers, slots: [...morning, latin], absences: [absent("t1")] });
      const shifts = classShifts(d, date);
      assert.equal(shifts.length, 1);
      assert.equal(shifts[0]?.kind, "esce");
      assert.equal(shifts[0]?.phrase, "esce alla 5ª");
      assert.equal(shifts[0]?.note, "Resta chi frequenta Latino (14:00).");
      assert.deepEqual(shifts[0]?.needs.map((n) => n.slot.periodId), ["p6"]);
    });

    it("se manca anche il docente di Latino non c’è avviso", () => {
      const d = withLatin(["Latino"], { teachers, slots: [...morning, latin], absences: [absent("t1"), absent("t-lat")] });
      const shifts = classShifts(d, date);
      assert.equal(shifts.length, 1);
      assert.equal(shifts[0]?.phrase, "esce alla 5ª");
      assert.equal(shifts[0]?.note, undefined);
      assert.deepEqual(shifts[0]?.needs.map((n) => n.slot.periodId), ["p6"]);
    });

    it("entra dopo: avvisa chi frequenta Latino alla 1ª", () => {
      const d = withLatin(["Latino"], {
        teachers,
        slots: [
          slot("c-2A", "p1", "t-lat", "Latino"),
          slot("c-2A", "p2", "t1"),
          slot("c-2A", "p3", "t1"),
          ...["p4", "p5", "p6"].map((p) => slot("c-2A", p, "t3")),
        ],
        absences: [absent("t1")],
      });
      const shifts = classShifts(d, date);
      assert.equal(shifts.length, 1);
      assert.equal(shifts[0]?.phrase, "entra alla 4ª");
      assert.equal(shifts[0]?.note, "Entra prima chi frequenta Latino (08:00).");
    });

    it("non entra: avvisa che entra solo chi frequenta Latino", () => {
      const d = withLatin(["Latino"], {
        teachers,
        slots: [...["p1", "p2", "p3", "p4", "p5", "p6"].map((p) => slot("c-2A", p, "t1")), latin],
        absences: [absent("t1")],
      });
      const shifts = classShifts(d, date);
      assert.equal(shifts.length, 1);
      assert.equal(shifts[0]?.phrase, "non entra");
      assert.equal(shifts[0]?.note, "Entra solo chi frequenta Latino (14:00).");
    });
  });

  it("non fa uscire prima se l’assenza non è assemblea", () => {
    const d = data({
      selectedDate: date,
      teachers: [teacher("t1", "Stella"), teacher("t3", "Cerri")],
      slots: ["p1", "p2", "p3", "p4", "p5", "p6"].map((p, i) => slot("c-2A", p, i < 3 ? "t3" : "t1")),
      absences: [{ ...absent("t1"), reason: "visita" }],
    });
    assert.equal(classShifts(d, date).length, 0);
    assert.equal(coverageNeeds(d, date).length, 3);
  });

  it("sintesi: solo chi è in assemblea, orari arrotondati", () => {
    const d = data({
      selectedDate: date,
      teachers: [teacher("t1", "Lepri"), teacher("t2", "Cerri"), teacher("t3", "Stella"), teacher("t4", "Gatti")],
      classes: [
        { id: "c-1A", name: "1ª A", grade: 1, section: "A", students: 18, tempo: "TN" },
        { id: "c-2A", name: "2ª A", grade: 2, section: "A", students: 20, tempo: "TN" },
        { id: "c-3A", name: "3ª A", grade: 3, section: "A", students: 18, tempo: "TN" },
      ],
      slots: [
        slot("c-1A", "p1", "t1"),
        slot("c-1A", "p2", "t1"),
        slot("c-1A", "p3", "t2"),
        slot("c-2A", "p1", "t2"),
        slot("c-2A", "p2", "t3"),
        slot("c-3B", "p1", "t3"),
        slot("c-3A", "p1", "t4"),
      ],
      absences: [
        { ...absent("t1"), allDay: false, periodIds: ["p1", "p2"] },
        { ...absent("t2"), allDay: false, periodIds: ["p1", "p2"] },
        { ...absent("t3"), reason: "visita" },
      ],
    });
    assert.equal(
      assemblySummary(d, date),
      [
        "Assemblea sindacale",
        "Test",
        "Lunedì 7 settembre, 08:00-10:00",
        "",
        "Aderiscono:",
        "Cerri, Lepri.",
        "",
        "Ingresso posticipato:",
        "2A: 09:00",
        "1A: 10:00",
        "Le altre classi entreranno regolarmente alle ore 08:00.",
      ].join("\n"),
    );
    assert.equal(assemblySummary(data({ selectedDate: date }), date), null);
  });

  it("elenca solo le ore eccedenti, con classe e orario", () => {
    const d = data({
      selectedDate: date,
      teachers: [teacher("t1", "Lepri"), teacher("t2", "Cerri")],
      substitutions: [
        {
          id: "s-ecc",
          date,
          periodId: "p1",
          classId: "c-1A",
          absentTeacherId: "t1",
          substituteId: "t2",
          type: "eccedente",
          activity: "",
          notes: "",
          subject: "Italiano",
        },
        {
          id: "s-disp",
          date,
          periodId: "p2",
          classId: "c-2A",
          absentTeacherId: "t1",
          substituteId: "t2",
          type: "disposizione",
          activity: "",
          notes: "",
          subject: "Italiano",
        },
      ],
    });
    const lines = eccedenteLines(d, "2026-09-01", "2027-08-31");
    assert.equal(lines.length, 1);
    assert.equal(lines[0]?.teacher, "Cerri X");
    assert.equal(lines[0]?.className, "1ª A");
    assert.equal(lines[0]?.hour, "1ª");
    assert.equal(lines[0]?.from, "08:00");
    assert.equal(lines[0]?.to, "09:00");
    const file = eccedenteXlsx(d, "2026-09-01", "2027-08-31");
    assert.match(file.name, /ore-eccedenti-/);
    assert.ok(file.size > 0);
  });

  it("non entra se la giornata della classe è tutta vuota", () => {
    const d = data({
      selectedDate: date,
      teachers: [teacher("t1", "Lepri")],
      slots: ["p1", "p2", "p3", "p4", "p5", "p6"].map((p) => slot("c-1A", p, "t1")),
      absences: [absent("t1")],
    });
    assert.equal(classShifts(d, date)[0]?.phrase, "non entra");
  });

  it("il sostegno in compresenza non tiene la classe: Lepri 1ª e 2ª, entra alla 3ª", () => {
    const d = data({
      selectedDate: date,
      teachers: [
        teacher("t1", "Lepri"),
        teacher("t-sos", "Longhi", "sostegno", ["Sostegno"]),
        teacher("t3", "Stella", "cattedra", ["Tecnologia"]),
      ],
      slots: [
        slot("c-1A", "p1", "t1", "Italiano"),
        slot("c-1A", "p2", "t1", "Italiano"),
        slot("c-1A", "p2", "t-sos", "Sostegno"),
        slot("c-1A", "p3", "t3", "Tecnologia"),
      ],
      absences: [
        {
          id: "a-t1",
          teacherId: "t1",
          dateFrom: date,
          dateTo: date,
          reason: "assemblea_sindacale",
          notes: "",
          allDay: false,
          periodIds: ["p1", "p2"],
        },
      ],
    });
    const shifts = classShifts(d, date);
    assert.equal(shifts.length, 1);
    assert.equal(shifts[0]?.classId, "c-1A");
    assert.equal(shifts[0]?.phrase, "entra alla 3ª");
    assert.deepEqual(
      shifts[0]?.needs.map((n) => n.slot.periodId).sort(),
      ["p1", "p2"],
    );
  });

  it("un buco in mezzo non è un cambio di orario", () => {
    const d = data({
      selectedDate: date,
      teachers: [teacher("t1", "Lepri"), teacher("t3", "Cerri")],
      slots: ["p1", "p2", "p3", "p4", "p5", "p6"].map((p) => slot("c-1A", p, p === "p3" ? "t1" : "t3")),
      absences: [absent("t1")],
    });
    assert.equal(classShifts(d, date).length, 0);
    assert.equal(isCovered(coverageNeeds(d, date)[0]!), false);
  });

  it("un docente di sostegno assente non si sostituisce e non sposta la classe", () => {
    const d = data({
      selectedDate: date,
      teachers: [
        teacher("t1", "Pastore"),
        teacher("t-sos", "Porcu", "sostegno", ["Sostegno"]),
      ],
      slots: [
        slot("c-3A", "p1", "t1", "Matematica"),
        slot("c-3A", "p1", "t-sos", "Sostegno"),
        slot("c-3A", "p2", "t1", "Matematica"),
        slot("c-3A", "p2", "t-sos", "Sostegno"),
        slot("c-3A", "p3", "t1", "Matematica"),
      ],
      absences: [absent("t-sos")],
    });
    assert.equal(coverageNeeds(d, date).length, 0);
    assert.equal(classShifts(d, date).length, 0);
  });

  it("il potenziamento non tiene la classe e non sposta ingresso o uscita", () => {
    const base = {
      selectedDate: date,
      teachers: [
        teacher("t1", "Cerri"),
        teacher("t-pot", "Albani", "potenziamento", ["Potenziamento"]),
      ],
      slots: [
        slot("c-2A", "p1", "t1", "Inglese"),
        slot("c-2A", "p1", "t-pot", "Potenziamento"),
        slot("c-2A", "p2", "t1", "Inglese"),
        slot("c-2A", "p3", "t1", "Inglese"),
      ],
    };
    const onlyPot = data({ ...base, absences: [absent("t-pot")] });
    assert.equal(classShifts(onlyPot, date).length, 0);

    const curricular = data({
      ...base,
      absences: [
        {
          id: "a-t1",
          teacherId: "t1",
          dateFrom: date,
          dateTo: date,
          reason: "assemblea_sindacale" as const,
          notes: "",
          allDay: false,
          periodIds: ["p1"],
        },
      ],
    });
    const shifts = classShifts(curricular, date);
    assert.equal(shifts.length, 1);
    assert.equal(shifts[0]?.phrase, "entra alla 2ª");
    assert.deepEqual(
      shifts[0]?.needs.map((n) => n.absence.teacherId),
      ["t1"],
    );
  });

  it("il foglio nomina chi è in assemblea, anche sostegno", () => {
    const lepri = teacher("t1", "Lepri");
    lepri.firstName = "Gilda";
    const porc = teacher("t-sos", "Porcu", "sostegno", ["Sostegno"]);
    porc.firstName = "Greta";
    const d = data({
      selectedDate: date,
      teachers: [lepri, porc],
      slots: [
        slot("c-1A", "p1", "t1"),
        slot("c-1A", "p2", "t1"),
        slot("c-1A", "p3", "t1"),
        slot("c-1A", "p1", "t-sos", "Sostegno"),
        slot("c-1A", "p2", "t-sos", "Sostegno"),
      ],
      absences: [
        { ...absent("t1"), allDay: false, periodIds: ["p1", "p2"] },
        { ...absent("t-sos"), allDay: false, periodIds: ["p1", "p2"] },
      ],
    });
    const shift = classShifts(d, date)[0]!;
    d.substitutions = shift.needs.map((n) => ({
      id: `s-${n.slot.id}`,
      date,
      periodId: n.slot.periodId,
      classId: n.slot.classId,
      absentTeacherId: n.absence.teacherId,
      substituteId: null,
      type: shift.kind,
      activity: "",
      notes: "",
      subject: n.slot.subject,
    }));
    const text = dailySheetText(d, date, coverageNeeds(d, date));
    assert.doesNotMatch(text, /Assemblea sindacale,/);
    assert.match(text, /assente Lepri \(assemblea\)/);
    assert.match(text, /entra alla 3ª/);
  });
});
describe("potenziamento fuori orario e ore in progetto", () => {
  const absence = {
    id: "a1",
    teacherId: "t-absent",
    dateFrom: "2026-09-07",
    dateTo: "2026-09-07",
    reason: "malattia" as const,
    notes: "",
    allDay: true,
    periodIds: [],
  };
  const pot = (id: string, disp: string[], away: { periodId: string; progetto?: boolean }[] = []): Teacher => ({
    ...teacher(id, id, "potenziamento", ["Potenziamento"]),
    dispSlots: disp.map((periodId) => ({ day: 1 as const, periodId })),
    awaySlots: away.map((a) => ({ day: 1 as const, ...a })),
  });

  function fixture(teachers: Teacher[]): PersistedData {
    return data({
      teachers: [teacher("t-absent", "Assente"), ...teachers],
      slots: [slot("c-1A", "p2", "t-absent")],
      absences: [absence],
    });
  }

  it("in un’ora a disposizione è proposto per primo e assegnato in automatico", () => {
    const d = fixture([pot("t-disp", ["p2", "p3"])]);
    const row = rankSubstitutes(d, needFor(d)).find((r) => r.teacher.id === "t-disp");
    assert.equal(row?.bucket, "disp");
    assert.equal(autoAssignPlan(d, d.selectedDate)[0]?.substituteId, "t-disp");
  });

  it("fuori dalle sue ore va in fondo con «Da avvisare» e non è assegnato in automatico", () => {
    const d = fixture([pot("t-dopo", ["p3", "p4"]), pot("t-sera", ["p5", "p6"]), pot("t-mai", [])]);
    const ranked = rankSubstitutes(d, needFor(d));
    const dopo = ranked.find((r) => r.teacher.id === "t-dopo");
    const sera = ranked.find((r) => r.teacher.id === "t-sera");
    const mai = ranked.find((r) => r.teacher.id === "t-mai");
    assert.equal(dopo?.bucket, "fuori-orario");
    assert.deepEqual(dopo?.reasons, ["Da avvisare", "Entrerebbe un’ora prima"]);
    assert.deepEqual(sera?.reasons, ["Da avvisare", "In servizio dalla 5ª ora alla 6ª ora"]);
    assert.deepEqual(mai?.reasons, ["Da avvisare", "Oggi non in servizio"]);
    assert.deepEqual(autoAssignPlan(d, d.selectedDate), []);
  });

  it("riconosce l’ora libera tra le sue ore e l’uscita un’ora dopo", () => {
    const d = fixture([pot("t-buco", ["p1", "p3"]), pot("t-esce", ["p1"])]);
    const ranked = rankSubstitutes(d, needFor(d));
    assert.match(ranked.find((r) => r.teacher.id === "t-buco")?.reasons.join(" ") ?? "", /Ora libera tra le sue ore/);
    assert.match(ranked.find((r) => r.teacher.id === "t-esce")?.reasons.join(" ") ?? "", /Uscirebbe un’ora dopo/);
  });

  it("le ore in progetto o altrove non si propongono e non si assegnano", () => {
    const cattedra: Teacher = {
      ...teacher("t-altrove", "Altrove"),
      awaySlots: [{ day: 1, periodId: "p2" }],
    };
    const d = fixture([pot("t-prog", ["p1", "p3"], [{ periodId: "p2", progetto: true }]), cattedra]);
    const ranked = rankSubstitutes(d, needFor(d));
    const prog = ranked.find((r) => r.teacher.id === "t-prog");
    const alt = ranked.find((r) => r.teacher.id === "t-altrove");
    assert.equal(prog?.bucket, "altrove");
    assert.deepEqual(prog?.reasons, ["In progetto"]);
    assert.equal(alt?.bucket, "altrove");
    assert.equal(alt?.reasons[0], "Altrove");
    assert.equal(ranked.at(-1)?.bucket, "altrove");
    assert.deepEqual(autoAssignPlan(d, d.selectedDate), []);
  });
});

describe("riepilogo: classe divisa", () => {
  const date = "2026-09-07";
  const base = () =>
    data({
      selectedDate: date,
      teachers: [teacher("t1", "Stella"), teacher("t2", "Cerri")],
      slots: [slot("c-1A", "p1", "t1"), slot("c-1A", "p2", "t1")],
      absences: [
        {
          id: "a1",
          teacherId: "t1",
          dateFrom: date,
          dateTo: date,
          reason: "malattia" as const,
          notes: "",
          allDay: false,
          periodIds: ["p1", "p2"],
        },
      ],
    });
  const sub = (d: PersistedData, periodId: string, type: "divisione" | "disposizione", substituteId: string | null) => ({
    id: `s-${periodId}`,
    date,
    periodId,
    classId: "c-1A",
    absentTeacherId: "t1",
    substituteId,
    type,
    activity: "",
    notes: "",
    subject: "Italiano",
  });

  it("con la classe divisa si scrive «classe divisa», non «copre classe divisa»; con un sostituto resta «copre»", () => {
    const d = base();
    d.substitutions = [sub(d, "p1", "divisione", null), sub(d, "p2", "disposizione", "t2")];
    const lines = dailySheetText(d, date, coverageNeeds(d, date)).split("\n");
    const p1 = lines.find((l) => l.startsWith("1ª ORA"))!;
    const p2 = lines.find((l) => l.startsWith("2ª ORA"))!;
    assert.match(p1, /\|  classe divisa$/);
    assert.doesNotMatch(p1, /copre/);
    assert.match(p2, /\|  copre Cerri/);
  });
});

describe("uscita didattica", () => {
  const date = "2026-09-07";
  const fixture = () =>
    data({
      selectedDate: date,
      classes: [
        { id: "c-1A", name: "1ª A", grade: 1, section: "A", students: 18, tempo: "TN" },
        { id: "c-2A", name: "2ª A", grade: 2, section: "A", students: 20, tempo: "TN" },
        { id: "c-3A", name: "3ª A", grade: 3, section: "A", students: 20, tempo: "TN" },
      ],
      teachers: [teacher("t-acc", "Guida"), teacher("t-free", "Libero"), teacher("t-busy", "Occupato")],
      slots: [
        // l'accompagnatore: 1ª ora nella classe in uscita, 2ª ora in un'altra classe
        slot("c-3A", "p1", "t-acc"),
        slot("c-1A", "p2", "t-acc"),
        // chi avrebbe avuto lezione nella classe in uscita
        slot("c-3A", "p2", "t-free"),
        slot("c-2A", "p2", "t-busy"),
      ],
      absences: [
        {
          id: "u1",
          teacherId: "t-acc",
          dateFrom: date,
          dateTo: date,
          reason: "uscita_didattica" as const,
          notes: "",
          allDay: false,
          periodIds: ["p1", "p2", "p3"],
          classIds: ["c-3A"],
        },
      ],
    });

  it("le lezioni della classe in uscita non vanno coperte; le altre ore dell'accompagnatore sì", () => {
    const needs = coverageNeeds(fixture(), date);
    assert.deepEqual(
      needs.map((n) => `${n.slot.classId}/${n.slot.periodId}`),
      ["c-1A/p2"],
    );
  });

  it("chi avrebbe avuto lezione nella classe in uscita è proposto per primo e assegnato in automatico", () => {
    const d = fixture();
    const ranked = rankSubstitutes(d, needFor(d));
    assert.equal(ranked[0]?.teacher.id, "t-free");
    assert.equal(ranked[0]?.bucket, "uscita");
    assert.equal(ranked.find((r) => r.teacher.id === "t-busy")?.bucket === "uscita", false);
    const plan = autoAssignPlan(d, date);
    assert.equal(plan.length, 1);
    assert.equal(plan[0].substituteId, "t-free");
  });

  it("l'uscita non conta tra le assenze del report", () => {
    const rows = absencesByReason(fixture(), date, date);
    assert.equal(rows.find((r) => r.teacherId === "t-acc")?.total ?? 0, 0);
  });

  it("il riepilogo dice chi accompagna quali classi, e l'accompagnatore risulta «in uscita»", () => {
    const d = fixture();
    const lines = dailySheetText(d, date, coverageNeeds(d, date)).split("\n");
    assert.equal(lines[1], "1ª–3ª ORA  -  3A  |  uscita didattica con Guida");
    assert.equal(lines[2], "");
    assert.match(lines.find((l) => l.startsWith("2ª ORA"))!, /\|  in uscita Guida  \|  DA COPRIRE|\|  in uscita Guida  \|  copre/);
  });
});
