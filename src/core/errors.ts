/** Which input a user-facing error is about, so the UI can mark that field invalid. */
export type InputField = 'content' | 'ssid' | 'password' | 'width' | 'maxPrint';

/** An error the user can fix by changing one input. Its message is shown as is. */
export class InputError extends Error {
  readonly field: InputField;

  constructor(message: string, field: InputField) {
    super(message);
    this.name = 'InputError';
    this.field = field;
  }
}
