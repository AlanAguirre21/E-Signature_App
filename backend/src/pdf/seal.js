// Server PAdES seal (spec §18.5): invisible CMS detached signature with the organization certificate.
import fs from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib';
import { P12Signer } from '@signpdf/signer-p12';
import { SignPdf } from '@signpdf/signpdf';
import { config } from '../config/index.js';

let p12 = null;
function loadP12() {
  if (p12) return p12;
  if (!config.seal.p12Path || !fs.existsSync(config.seal.p12Path)) {
    throw new Error(`Seal certificate not found (SEAL_P12_PATH=${config.seal.p12Path || '<empty>'}). Run "npm run setup:dev" in development.`);
  }
  p12 = fs.readFileSync(config.seal.p12Path);
  return p12;
}

/**
 * Seal a working PDF. The input is never modified; returns the sealed bytes.
 * @param {Buffer} workingBytes
 * @param {{reason: string, signingTime?: Date}} opts
 */
export async function sealPdf(workingBytes, { reason, signingTime = new Date() }) {
  const pdfDoc = await PDFDocument.load(workingBytes, { updateMetadata: false });
  pdflibAddPlaceholder({
    pdfDoc,
    reason,
    contactInfo: '',
    name: config.seal.name,
    location: config.seal.location,
    signingTime,
    signatureLength: 16_384,
    subFilter: 'adbe.pkcs7.detached',
    appName: 'ZF El Salto E-Signature Portal',
  });
  const withPlaceholder = Buffer.from(await pdfDoc.save({ useObjectStreams: false }));
  const signer = new P12Signer(loadP12(), { passphrase: config.seal.passphrase });
  return Buffer.from(await new SignPdf().sign(withPlaceholder, signer, signingTime));
}

/** For /admin/status: subject and validity of the seal certificate. */
export async function sealCertificateInfo() {
  const forge = (await import('node-forge')).default;
  const der = forge.util.decode64(loadP12().toString('base64'));
  const pkcs12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(der), config.seal.passphrase);
  const bag = pkcs12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag]?.[0];
  const cert = bag?.cert;
  if (!cert) return null;
  return {
    subject: cert.subject.attributes.map((a) => `${a.shortName}=${a.value}`).join(', '),
    issuer: cert.issuer.attributes.map((a) => `${a.shortName}=${a.value}`).join(', '),
    notBefore: cert.validity.notBefore,
    notAfter: cert.validity.notAfter,
    selfSigned: cert.isIssuer(cert),
  };
}
