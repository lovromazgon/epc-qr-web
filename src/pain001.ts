import type { InvoiceRecord } from "./types";

export interface Debtor {
  name: string;
  iban: string;
  bic: string;
}

// SEPA names and references are ASCII in practice; strip diacritics (č → c, đ → d)
// so the bank's import does not reject Slovenian letters.
function ascii(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/Đ/g, "D");
}

function xml(text: string): string {
  return ascii(text).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * Build a SEPA credit transfer file (pain.001.001.03) with one transfer per
 * invoice, all from one account on one date. George's "Data import" accepts it.
 */
export function buildPain001(invoices: InvoiceRecord[], debtor: Debtor, now = new Date()): string {
  if (invoices.length === 0) throw new Error("No invoices to export.");

  const cents = invoices.reduce((sum, i) => sum + Math.round(i.fields.amount * 100), 0);
  const total = (cents / 100).toFixed(2);
  const count = invoices.length;
  const id = `EPC${now.getTime()}`;
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const iban = (value: string) => value.replace(/\s+/g, "");

  const transfers = invoices.map(({ fields: f }) => {
    // Same text as the EPC QR code: the reference, else the purpose.
    const remittance = (f.reference || f.purposeText).trim().slice(0, 140);
    return `      <CdtTrfTxInf>
        <PmtId><EndToEndId>NOTPROVIDED</EndToEndId></PmtId>
        <Amt><InstdAmt Ccy="EUR">${f.amount.toFixed(2)}</InstdAmt></Amt>
        <Cdtr><Nm>${xml(f.recipientName.trim().slice(0, 70))}</Nm></Cdtr>
        <CdtrAcct><Id><IBAN>${xml(iban(f.recipientIban))}</IBAN></Id></CdtrAcct>${
          remittance ? `\n        <RmtInf><Ustrd>${xml(remittance)}</Ustrd></RmtInf>` : ""
        }
      </CdtTrfTxInf>`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03">
  <CstmrCdtTrfInitn>
    <GrpHdr>
      <MsgId>${id}</MsgId>
      <CreDtTm>${now.toISOString().slice(0, 19)}</CreDtTm>
      <NbOfTxs>${count}</NbOfTxs>
      <CtrlSum>${total}</CtrlSum>
      <InitgPty><Nm>${xml(debtor.name)}</Nm></InitgPty>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>${id}-1</PmtInfId>
      <PmtMtd>TRF</PmtMtd>
      <NbOfTxs>${count}</NbOfTxs>
      <CtrlSum>${total}</CtrlSum>
      <PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl></PmtTpInf>
      <ReqdExctnDt>${day}</ReqdExctnDt>
      <Dbtr><Nm>${xml(debtor.name)}</Nm></Dbtr>
      <DbtrAcct><Id><IBAN>${xml(iban(debtor.iban))}</IBAN></Id></DbtrAcct>
      <DbtrAgt><FinInstnId><BIC>${xml(debtor.bic.trim())}</BIC></FinInstnId></DbtrAgt>
      <ChrgBr>SLEV</ChrgBr>
${transfers.join("\n")}
    </PmtInf>
  </CstmrCdtTrfInitn>
</Document>
`;
}
