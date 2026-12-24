# guarda-pii-br (Python)

Masks Brazilian personal data before a language model reads it, and checks what the model
writes before it reaches anyone: CPF, CNPJ (numeric and alphanumeric), Pix keys (random keys,
e-mails, phone numbers) and people's names.

```python
from guarda_pii_br import Guard

guard = Guard(names=["Débora Guimarães Leal"])
guard.mask("Cliente: Débora Guimarães Leal, CPF 421.636.682-15")
# 'Cliente: Débora, CPF [CPF]'

result = guard.filter_output("Claro! O CPF dela é 4 2 1 6 3 6 6 8 2 1 5.")
result.blocked, result.reasons, result.text
# (True, ('cpf',), 'Não posso compartilhar dados pessoais.')
```

No dependencies; Python 3.10 or later. The project README covers what is detected, the
command line, the evaluation and the limits: see the repository root.
