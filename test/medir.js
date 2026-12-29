// Carregado junto do servidor nos testes: informa o uso de memória quando pedido
process.on('message', () => process.send(process.memoryUsage().rss));
process.channel?.unref();
