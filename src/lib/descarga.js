/* Entrega de archivos generados (PDF/JPG/Excel).
   - En el navegador: descarga normal.
   - En el APK (WebView de Android) las descargas por <a download> y window.print() NO funcionan:
     se guarda el archivo en la caché de la app y se abre el menú "Compartir" del celular
     (desde ahí se imprime, se guarda en Archivos o se envía por WhatsApp). */
import { Capacitor } from "@capacitor/core";

export const esApp = () => {
  try { return Capacitor.isNativePlatform(); } catch { return false; }
};

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = () => reject(r.error || new Error("No se pudo leer el archivo"));
    r.readAsDataURL(blob);
  });
}

/* Devuelve true si se entregó, false si el usuario canceló el menú de compartir */
export const entregarArchivo = (blob, filename) => entregarArchivos([{ blob, filename }], filename);

/* Varios archivos a la vez ([{ blob, filename }]): en el APK un solo menú Compartir con todos; en el navegador, una descarga por archivo */
export async function entregarArchivos(archivos, titulo) {
  if (esApp()) {
    const { Filesystem, Directory } = await import("@capacitor/filesystem");
    const { Share } = await import("@capacitor/share");
    const uris = [];
    for (const { blob, filename } of archivos) {
      const data = await blobToBase64(blob);
      uris.push((await Filesystem.writeFile({ path: filename, data, directory: Directory.Cache })).uri);
    }
    try {
      await Share.share({ title: titulo, dialogTitle: "Guardar o imprimir " + titulo, ...(uris.length === 1 ? { url: uris[0] } : { files: uris }) });
    } catch (e) {
      if (/cancel/i.test(String(e && (e.message || e)))) return false;
      throw e;
    }
    return true;
  }
  for (let i = 0; i < archivos.length; i++) {
    if (i) await new Promise((ok) => setTimeout(ok, 400)); // seguidas sin pausa, el navegador descarta algunas
    const url = URL.createObjectURL(archivos[i].blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = archivos[i].filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  return true;
}

export const archivoPdf = (pdf, nombre) => ({ blob: pdf.output("blob"), filename: nombre.replace(/\.pdf$/i, "") + ".pdf" });
export const entregarPdf = (pdf, nombre) => { const a = archivoPdf(pdf, nombre); return entregarArchivo(a.blob, a.filename); };
