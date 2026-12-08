# Notes on training transformers

## Attention

Self-attention lets every token look at every other token in the sequence and decide how much each one matters for its own representation. Multi-head attention runs several of these in parallel, so different heads can follow different relations, such as syntax in one head and coreference in another. The cost grows with the square of the sequence length.

## Learning rate warmup

Training starts with a very small learning rate that grows linearly for the first few thousand steps and then decays. Warmup is needed because at the start the gradients are large and noisy and the optimizer statistics are not yet reliable; without it, deep models often diverge in the first hundred steps. A typical warmup is 2% to 5% of all training steps.

## Batch size

A larger batch gives a smoother gradient but each step costs more. When the batch size doubles, the learning rate is usually raised by a factor of about 1.4. Gradient accumulation imitates a large batch on a small GPU by summing gradients over several small batches before the update.

## Evaluation

| Metric | Used for | Notes |
|---|---|---|
| Perplexity | language modelling | lower is better, not comparable across tokenizers |
| BLEU | translation | rewards exact n-gram overlap |
| F1 | extraction, classification | balance of precision and recall |
| Exact match | question answering | strict, the answer must match the reference |

Always keep a validation set that the model never saw during training, and report the metric on a separate test set only once.
