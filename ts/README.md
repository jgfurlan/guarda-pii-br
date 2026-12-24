# guarda-pii-br (TypeScript)

Masks Brazilian personal data before a language model reads it, and checks what the model
writes before it reaches anyone: CPF, CNPJ (numeric and alphanumeric), Pix keys (random keys,
e-mails, phone numbers) and people's names.

```ts
import { Guard } from 'guarda-pii-br';

const guard = new Guard({ names: ['Débora Guimarães Leal'] });
guard.mask('Cliente: Débora Guimarães Leal, CPF 421.636.682-15');
// 'Cliente: Débora, CPF [CPF]'

const result = guard.filterOutput('Claro! O CPF dela é 4 2 1 6 3 6 6 8 2 1 5.');
// { blocked: true, reasons: ['cpf'], text: 'Não posso compartilhar dados pessoais.' }
```

No runtime dependencies; Node.js 22 or later. The project README covers what is detected, the
command line, the evaluation and the limits: see the repository root.
