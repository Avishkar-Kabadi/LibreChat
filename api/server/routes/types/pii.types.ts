export interface PIIMatch {
  type: "EMAIL" | "PHONE" | "NAME" | "SECRET";
  value: string;
}

export interface VaultMap {
  [token: string]: string;
}