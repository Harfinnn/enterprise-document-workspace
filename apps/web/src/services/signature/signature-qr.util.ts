
import QRCode from "qrcode";
import edwLogo from "../../assets/logoAldoNew.png";

export async function generateSignatureQrDataUrl(
  identifier: string,
): Promise<string> {
  if (!identifier.trim()) {
    throw new Error("Verification identifier tidak ditemukan.");
  }

  const appBaseUrl =
    import.meta.env.VITE_PUBLIC_APP_URL?.replace(/\/+$/, "") ||
    window.location.origin;

  const verificationUrl = `${appBaseUrl}/public/signature-verification/${encodeURIComponent(identifier)}`;

  const qrDataUrl = await QRCode.toDataURL(verificationUrl, {
    errorCorrectionLevel: "H",
    margin: 2,
    width: 640,
    type: "image/png",
    color: {
      dark: "#FFFFFF",
      light: "#000000",
    },
  });

  const loadImage = (src: string): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Gagal memuat gambar QR atau logo EDW."));
      image.src = src;
    });

  const [logo, qrImage] = await Promise.all([
    loadImage(edwLogo),
    loadImage(qrDataUrl),
  ]);

  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 640;

  const context = canvas.getContext("2d");

  if (!context) {
    throw new Error("Canvas tidak tersedia.");
  }

  context.drawImage(qrImage, 0, 0, 640, 640);

  const logoAreaSize = 250;

  context.save();
  context.beginPath();
  context.arc(320, 320, logoAreaSize / 2, 0, Math.PI * 2);
  context.clip();

  context.fillStyle = "#000000";
  context.beginPath();
  context.arc(320, 320, logoAreaSize / 2, 0, Math.PI * 2);
  context.fill();

  const logoSize = 230;
  const logoPosition = (640 - logoSize) / 2;

  context.drawImage(
    logo,
    logoPosition,
    logoPosition,
    logoSize,
    logoSize,
  );

  context.restore();

  return canvas.toDataURL("image/png");
}
