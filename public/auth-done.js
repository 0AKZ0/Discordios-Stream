// Fim do login com Discord: avisa a aba do site e fecha a janelinha
new BroadcastChannel('discord-auth').postMessage(document.currentScript.dataset.result);
window.close();
setTimeout(() => location.replace('/'), 400);
