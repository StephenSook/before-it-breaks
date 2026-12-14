/** An error whose message a person may read as it is. Every other error becomes one general sentence at the edge. */
export class Plain extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Plain';
  }
}
