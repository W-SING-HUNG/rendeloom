import sourceFiles from "./distribution-files.json" with { type: "json" };
import pkg from "../package.json" with { type: "json" };

export { sourceFiles };
export const history = [
  ["1.6.0", "RENDELOOM_LEGACY_160", "e1d6c96f91993820240db6590cbbbbe54b9154e307b63d2a92217659aed88fb7"],
  ["1.6.1", "RENDELOOM_LEGACY_161", "03bd186988368321584fcaf7c07aec1c3a27183171744b565fe324acf49ca888"],
  ["1.7.0", "RENDELOOM_LEGACY_170", "dcdd67772b5575e53ec0ae367966accdbd7b6ba38e65835218104681acc74479"],
  ["1.7.1", "RENDELOOM_LEGACY_171", "5ae48bae78d16de34a1d748a56f8886a76c2fe852ef3e884232a7844f213cd04"],
  ["1.7.2", "RENDELOOM_LEGACY_172", "37e33567fa1c705746595bc933b45dec3433b6c04de18f3c809c366e230ede9f"],
  ["1.8.0", "RENDELOOM_LEGACY_180", "61389835154599cbbf910ce7aa991d8a832ca6d4c3e904e7ea5fa1e97da109d9"],
  ["1.9.0", "RENDELOOM_LEGACY_190", "d3a5579776a71a0851d12cd66ded178af7c04b8c1cb14da43c5090ce4806a749"],
  ["1.10.0", "RENDELOOM_LEGACY_1100", "5ea921fc7d7e2f465a6ce6e517cd065d9156bff2248401d22ea2230e947bba90"],
  ["1.11.0", "RENDELOOM_LEGACY_1110", "9cac863a0232570751512bc3b48d9046b54bbd0adc21b62f1cb162f4363ec6f9"],
  ["1.12.0", "RENDELOOM_LEGACY_1120", "0ed4570afe2271b0d55cabc27110d5fefa8010abdc80ac9ed280c61282436ede"],
  ["1.13.0", "RENDELOOM_LEGACY_1130", "755654be795910290cb8f4b4fab5a518656e62758939c03a6a0294b59f72badd"],
  ["1.14.0", "RENDELOOM_LEGACY_1140", "3e884cf36804af9598e83cffed41abc6c2a21ae496aec9a1ba77f03b65c1b456"],
  ["1.15.0", "RENDELOOM_LEGACY_1150", "8a342e13922996182cc8482b87db52e979d50d9d0712cc87682660525511fa24"],
  ["1.16.0", "RENDELOOM_LEGACY_1160", "ce5b82ac45df5bdaf890942bc39a74cb231ef5f1f7afe577bf896fbf9d8898fd"],
  ["1.17.0", "RENDELOOM_LEGACY_1170", "6355f60cfb6eee02373dc84871294af2707b3e6ade703b1be22caf7a05828e0e"],
  ["1.18.0", "RENDELOOM_LEGACY_1180", "fb3ca4010da845a3e34c996a291c5be48c211568ebd388aab60e04ca7053141c"],
  ["1.19.0", "RENDELOOM_LEGACY_1190", "4c4cd19c4b144ba285fe3a81efec7077f5ec3b25457592ee6be948e67c3a9b66"],
  ["1.19.1", "RENDELOOM_LEGACY_1191", "f68c5854b9da32594c1db8f9b9416b043eddf311c22b66a64a26000a7c69ac23"],
  ["1.20.0", "RENDELOOM_LEGACY_1200", "f8178804ed668786a2de6b134f8f43a3082fc8eff08cd3f5dd783e5f1d770098"],
  ["1.21.0", "RENDELOOM_LEGACY_1210", "1f022ad6ff251581e8d9827f129c84e658b43039bb59d3d3e82f23295dbebd09"],
  ["1.22.0", "RENDELOOM_LEGACY_1220", "cdfbfa79395bc5999397609b7dfbbf87a6f5e9700e5e2b15f593ab9e7f2da380"],
  ["1.22.1", "RENDELOOM_LEGACY_1221", "b5604968379236dcc2029f808e9d9545724b60e22f5b3822d6c6c6503603fd78"],
  ["1.23.0", "RENDELOOM_LEGACY_1230", "9abf47e91c898dc20f3d88c173f6089ea6abd60d9cba016510470e10f4d9243f"],
  ["1.24.0", "RENDELOOM_LEGACY_1240", "8882438bb62354d796065de2362df9a37543bd4dba4bf8d1d82f2ca75ee5f04d"],
];
export const publicFiles = new Set(sourceFiles.filter(name => name.startsWith("public/")));
publicFiles.add("public/downloads/SHA256SUMS.txt");
for (const version of [...history.map(([version]) => version), pkg.version]) {
  publicFiles.add("public/downloads/rendeloom-" + version + ".zip");
  publicFiles.add("public/downloads/SHA256SUMS-" + version + ".txt");
}
