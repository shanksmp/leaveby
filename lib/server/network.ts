import raw from "@/public/network.json";
import { decodeNetwork, type RawNetwork } from "../network";

let net: ReturnType<typeof decodeNetwork> | undefined;
export const network = () => (net ??= decodeNetwork(raw as unknown as RawNetwork));
