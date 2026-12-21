/** Where collecting sends what it finds wrong or worth noting in raw input. */
export interface Findings {
	/** A record that passed its schema but breaks the contract: counted as invalid for gate G2. */
	reject(source: string, message: string): void;
	note(line: string): void;
}
