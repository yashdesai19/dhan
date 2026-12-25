// Hands an exported file to the user: the phone's share sheet.
import { File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';

async function share(uri: string, title: string, mimeType: string, UTI: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing isn’t available on this device.');
  await Sharing.shareAsync(uri, { mimeType, dialogTitle: title, UTI });
}

export async function shareCsv(csv: string, name: string, title: string): Promise<void> {
  const file = new File(Paths.cache, `${name}.csv`);
  file.create({ overwrite: true });
  file.write(csv);
  await share(file.uri, title, 'text/csv', 'public.comma-separated-values-text');
}

export async function sharePdf(html: string, title: string): Promise<void> {
  const { uri } = await Print.printToFileAsync({ html });
  await share(uri, title, 'application/pdf', 'com.adobe.pdf');
}
