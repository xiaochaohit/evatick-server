# Third-party notices

evatick Server is distributed under the MIT License in `LICENSE`. Its direct
runtime dependencies are installed separately by Python or pnpm and remain
subject to their own licenses. They are not vendored in this repository.

| Dependency | Use | License |
| --- | --- | --- |
| [AKShare](https://github.com/akfamily/akshare) | evatick Server data provider | MIT |
| [BaoStock](http://www.baostock.com) | evatick Server fallback data source | BSD License, as declared by the 0.9.3 package metadata |
| [Cordis](https://github.com/deepseek-ai/deepseek-harness/tree/main/vendor/cordis) | evatick Server plugin lifecycle | MIT |
| [DuckDB Node API](https://github.com/duckdb/duckdb-node-neo) | Local historical-data warehouse | MIT |
| [Fastify](https://github.com/fastify/fastify) | evatick Server HTTP transport | MIT |
| China Galaxy Securities AmazingData / TGW | Optional paid market-data provider; installed separately and not redistributed by this repository | Proprietary; account agreement and vendor authorization apply |

AmazingData and TGW wheels, documentation, credentials, and market data are not
included in this repository. Operators must obtain them directly through an
authorized China Galaxy Securities channel and confirm that server-side use,
local caching, AI processing, multi-user display, and API output are permitted
before enabling the provider outside a personal environment.

## AKShare license

Copyright (c) 2019–2026 Albert King

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
