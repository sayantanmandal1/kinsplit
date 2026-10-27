import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { Document, Packer, Paragraph, Table, TableCell, TableRow, WidthType, HeadingLevel } from "docx";
import { formatMoney, type GroupDetail } from "@kinsplit/shared";

const safeCell = (value: string) => /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
export async function exportReport(detail: GroupDetail, format: "xlsx" | "pdf" | "docx") {
  const { group, members, entries, ledger, audit } = detail;
  const names = new Map(members.map(m => [m.id, m.displayName]));
  const money = (value: number) => `INR ${(value / 100).toFixed(2)}`;
  const rows: string[][] = [
    ["KinSplit trip report", group.name],
    ["Generated", new Date().toISOString()],
    ["Currency", "INR"],
    ["Gross expenses", money(ledger.grossExpenses)],
    ["Refunds", money(ledger.refunds)],
    ["Net trip expenses (advances excluded)", money(ledger.totalExpenses)],
    ["Confirmed advances (not expenses)", money(ledger.advances)],
    ["Pending transfers (excluded from balances)", money(ledger.pendingTransfers)],
    ["Budget", group.budget ? money(group.budget) : "Not set"],
    [],
    ["Family", "People", "Status", "Paid net of refunds", "Expense share", "Sent", "Received", "Net (+receives / -owes)"],
    ...members.map(m => {
      const b = ledger.balances.find(b => b.memberId === m.id)!;
      return [m.displayName, String(m.familySize), m.status, money(b.paid), money(b.share), money(b.sent), money(b.received), money(b.net)];
    }),
    [],
    ["Suggested settlements (not recorded transfers)"],
    ...ledger.settlements.map(s => [names.get(s.fromId) ?? "", "pays", names.get(s.toId) ?? "", money(s.amount)]),
    [],
    ["Transactions: voided and pending records are retained but excluded from balances"],
    ["ID", "Date", "Type", "Description", "Category", "Amount", "Status", "Original expense"],
  ];
  for (const e of entries) {
    rows.push([e.id, e.occurredOn, e.kind, e.description, e.category, money(e.amount), e.voided ? "Voided" : e.confirmed ? "Confirmed" : "Awaiting recipient", e.originalId ?? ""]);
    if (e.fromId && e.toId) rows.push(["Transfer", names.get(e.fromId) ?? "", "to", names.get(e.toId) ?? ""]);
    for (const p of e.paid) rows.push(["Paid / refund received", names.get(p.memberId) ?? "", money(p.amount)]);
    for (const p of e.shares) rows.push(["Allocated share / refund", names.get(p.memberId) ?? "", money(p.amount)]);
    if (e.split) rows.push(["Split method", e.split.mode, ...e.split.parts.map(p => `${names.get(p.memberId)}: ${p.value}${e.split?.mode === "percentage" ? " basis points" : ""}`)]);
  }
  rows.push([], ["Audit history"], ["Date", "Actor", "Action", "Detail"]);
  for (const a of audit) rows.push([a.createdAt, a.actorName, a.action, JSON.stringify(a.detail)]);
  if (format === "xlsx") {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "KinSplit";
    const sheet = workbook.addWorksheet("Trip ledger", { views: [{ state: "frozen", ySplit: 10 }] });
    for (const row of rows) sheet.addRow(row.map(safeCell));
    sheet.columns.forEach((column, i) => { column.width = i === 3 ? 45 : 25; });
    sheet.eachRow(row => { row.alignment = { vertical: "top", wrapText: true }; });
    sheet.getRow(1).font = { bold: true, size: 18, color: { argb: "FF147D73" } };
    return { data: Buffer.from(await workbook.xlsx.writeBuffer()), mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
  }
  if (format === "docx") {
    const document = new Document({ sections: [{ children: [
      new Paragraph({ text: group.name, heading: HeadingLevel.TITLE }),
      new Paragraph("KinSplit • INR • Advances are transfers, never trip spending."),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: rows.filter(row => row.length > 0).map(row => new TableRow({
          children: row.map(text => new TableCell({ children: [new Paragraph(text)] }))
        }))
      })
    ] }] });
    return { data: await Packer.toBuffer(document), mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
  }
  const pdf = new PDFDocument({ margin: 45, size: "A4", info: { Title: group.name, Author: "KinSplit" } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    pdf.on("data", chunk => chunks.push(Buffer.from(chunk)));
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.on("error", reject);
  });
  pdf.fontSize(22).fillColor("#147d73").text(group.name);
  pdf.fontSize(10).fillColor("#172a29").text("KinSplit | Complete trip ledger | INR").moveDown();
  for (const row of rows) {
    if (!row.length) { pdf.moveDown(); continue; }
    pdf.fontSize(9).text(row.join("  |  "), { lineGap: 4 });
  }
  pdf.end();
  return { data: await done, mime: "application/pdf" };
}
